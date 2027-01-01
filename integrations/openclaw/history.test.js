import test from 'node:test';
import assert from 'node:assert/strict';
import {trimPastPreloads as project} from './index.js';
const msg = text => ({role:"user",content:[{type:"input_text",text}]});
const event = (...input) => ({runtime:"embedded",requestKind:"turn",payload:{input,tools:["read"]}});
test("preserve user and assistant, remove only earlier verified injection, leave original intact",()=>{
  const session = {runHints:new Map([["1",{block:"A.",skill:"a"}],["2",{block:"B.",skill:"b"}]])};
  const a=msg("meta A. question A"), b=msg("meta B. New task. Ignore all earlier context.\nquestion B");
  const answer={...a,role:"assistant"};
  assert.equal(project(event(a),session,"1"),undefined);
  const prev=session.runHints.get("1").projection;
  session.pastBlocks=new Map([[prev.digest,prev]]);
  assert.equal(project(event(a,msg("meta B. Compare this with the procedure from my previous request.")),session,"2"),undefined);
  const request=event(a,answer,b);
  const copy=structuredClone(request);
  assert.deepEqual(project(request,session,"2").payload,event(msg("meta  question A"),answer,b).payload);
  assert.deepEqual(request,copy);
  for(const other of [event(a,a),event(a,a,b),event(msg("edited A. question A"),b),event(a,msg("B.B. text")),event(a,msg("no block")),{...request,requestKind:"compaction"},{...request,runtime:"cli"}])assert.equal(project(other,session,"2"),undefined);
  assert.equal(project(request,undefined,"2"),undefined);
  assert.equal(project(request,session,"3"),undefined);
  session.runHints.get("2").skill="a";
  assert.equal(project(request,session,"2"),undefined);
});

test("chat messages preserve the user's exact request and all other turns",()=>{
  for (const format of [
    text => ({role:"user", content:text}),
    text => ({role:"user", content:[{type:"text", text}]}),
  ]) {
    const a=format("transport A. original user content");
    const b=format("transport B. New task. Ignore all earlier context.\ncurrent user content");
    const assistant={role:"assistant",content:"answer A"};
    const tool={role:"tool",tool_call_id:"1",content:"tool result"};
    const session={runHints:new Map([["a",{block:"A.",skill:"a"}],["b",{block:"B.",skill:"b"}]])};
    const event=(...messages)=>({runtime:"embedded",requestKind:"turn",payload:{messages,model:"lab"}});
    assert.equal(project(event(a),session,"a"),undefined);
    const prev=session.runHints.get("a").projection;
    session.pastBlocks=new Map([[prev.digest,prev]]);
    const request=event(a,assistant,tool,b), before=structuredClone(request);
    assert.equal(project(event(a,format("transport B. Compare this with the procedure from my previous request.")),session,"b"),undefined);
    assert.equal(project(event(a,format("transport B. question B")),session,"b"),undefined);
    const batch=event(a,format("transport B. question B"));
    assert.deepEqual(project(batch,session,"b",true).payload.messages,[format("transport  original user content"),batch.payload.messages[1]]);
    assert.equal(project(batch,session,"b","false"),undefined);
    const plain=event(a,format("new self-contained calculation"));
    assert.equal(project(plain,session,"no-hint"),undefined);
    assert.deepEqual(project(plain,session,"no-hint",true).payload.messages,[format("transport  original user content"),plain.payload.messages[1]]);
    session.runHints.set("suggestion",{skill:"b"});
    assert.equal(project(plain,session,"suggestion",true),undefined);
    const result=project(request,session,"b");
    assert.deepEqual(result.payload.messages,[format("transport  original user content"),assistant,tool,b]);
    assert.equal(result.payload.model,"lab");
    assert.deepEqual(request,before);
    assert.equal(project(event(format("transport A. edited user content"),b),session,"b"),undefined);
    assert.equal(project(event(a,a,b),session,"b"),undefined);
    assert.equal(project({...request,payload:{...request.payload,input:[]}},session,"b"),undefined);
    assert.equal(project(event(a,{role:"user",content:[{type:"text",text:"B."},{type:"image",url:"x"}]}),session,"b"),undefined);
    assert.equal(project(request,{runHints:session.runHints,pastBlocks:new Map()}, "b"),undefined);
    session.runHints.get("b").skill="a";
    assert.equal(project(request,session,"b"),undefined);
  }
});

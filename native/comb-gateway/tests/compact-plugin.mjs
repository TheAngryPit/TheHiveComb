import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import plugin from "../../../integrations/openclaw/index.js";

const dir=await mkdtemp(join(tmpdir(),"comb-compact-plugin-"));
const token=join(dir,"token");
await writeFile(token,"synthetic");
const handle="v:0123456789abcdef01234567";
const original=globalThis.fetch;
let mode="compact",requests=[];
const hooks={};
const decisions=[];
const api={
  pluginConfig:{gatewayUrl:"http://127.0.0.1/mcp",tokenFile:token,preload:true,hintSource:"auto"},
  config:{},
  runtime:{decisions:{evaluate(input){decisions.push(input);return Promise.resolve({status:"unavailable"});}}},
  logger:{info(){},warn(){}},
  registerTool(){},
  on(name,handler){hooks[name]=handler;},
};
globalThis.fetch=async (_url,init)=>{
  const r=JSON.parse(init.body);requests.push(r);
  let result;
  if(r.method==="theangryskills/library"){
    if(mode==="denied") return Response.json({jsonrpc:"2.0",id:r.id,error:{code:-32001,message:"denied"}});
    if(r.params.projection==="names"&&mode==="legacy-reject") return Response.json({jsonrpc:"2.0",id:r.id,error:{code:-32602,message:"unknown parameter"}});
    if(r.params.projection==="names"&&mode==="compact") result={status:"ok",projection:"names",names:["synthetic"],openclaw_selection_only:true};
    else if(r.params.projection==="names"&&mode==="malformed") result={status:"ok",projection:"names",names:[{"name":"synthetic"}],openclaw_selection_only:true};
    else result={status:"ok",skills:[{name:"synthetic",description:"A helpful procedure"},{name:"other",description:"Another procedure"}],openclaw_selection_only:true};
  } else if(r.method==="theangryskills/hint"){
    result=mode==="fallback"?{status:"ok",action:"quiet"}:{status:"ok",action:"hint",why:"preload",selection_only:true,skill:"synthetic",handle};
    if(mode.startsWith("inline")){
      result.inline_preload="comb-v1";
      result.inline={status:"ok",name:"synthetic",body:"procedure",handle,resources_total:0,receipt:"a".repeat(32)};
      if(mode==="inline-invalid") result.inline.handle="v:"+"b".repeat(24);
      if(mode==="inline-revoked") api.config={agents:{defaults:{skills:[]}}};
    }
  } else if(r.method==="tools/call"){
    result={structuredContent:{status:"ok",name:"synthetic",handle,body:"procedure"}};
  } else result={status:"ok"};
  return Response.json({jsonrpc:"2.0",id:r.id,result});
};
try {
  plugin.register(api);
  async function ask(session){
    return hooks.before_prompt_build({currentUserMessage:"Please do a task"},{agentId:"agent",sessionId:session});
  }
  assert.match((await ask("compact")).prependContext,/procedure/);
  assert.equal(requests[0].params.projection,"names");
  mode="legacy";requests=[];
  assert.match((await ask("legacy")).prependContext,/procedure/);
  assert.equal(requests[0].params.projection,"names");
  mode="legacy-reject";requests=[];
  assert.match((await ask("legacy-reject")).prependContext,/procedure/);
  assert.equal(requests[0].params.projection,"names");
  assert(!requests[1].params.projection);
  mode="denied";requests=[];
  assert.equal(await ask("denied"),undefined);
  assert.equal(requests.length,1);
  mode="malformed";requests=[];
  assert.equal(await ask("malformed"),undefined);
  assert(!requests.some(r=>r.method==="tools/call"));
  mode="fallback";requests=[];decisions.length=0;
  await ask("fallback");
  assert(requests.some(r=>r.method==="theangryskills/library"&&!r.params.projection));
  assert(JSON.stringify(decisions).includes("A helpful procedure"));
  console.log("compact projection, legacy fallback, malformed data and full catalog isolation passed");
  api.pluginConfig.inlinePreload=true;
  api.pluginConfig.hintSource="gateway";
  for(mode of ["inline","inline-invalid","inline-revoked","legacy"]){
    api.config={};
    requests=[];
    const ctx={agentId:"agent",sessionId:"trial-"+mode,runId:"run-"+mode};
    const output=await hooks.before_prompt_build({currentUserMessage:"Please do a task"},ctx);
    assert.equal(requests[0].params.inline_preload,"comb-v1");
    assert.deepEqual(requests.map(r=>r.method),mode==="legacy"
      ? ["theangryskills/hint","theangryskills/library","tools/call"] : ["theangryskills/hint"]);
    if(mode==="inline"||mode==="legacy") assert.match(output.prependContext,/procedure/);
    else assert.equal(output,undefined);
    await hooks.agent_end({},ctx);
    assert.equal(requests.at(-1).method,"theangryskills/run_finished");
    assert.equal(requests.at(-1).params.inline_receipt,mode==="inline"?"a".repeat(32):undefined);
  }
} finally {
  globalThis.fetch=original;
  await rm(dir,{recursive:true,force:true});
}

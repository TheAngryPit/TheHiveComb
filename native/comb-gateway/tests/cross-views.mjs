import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {join} from "node:path";
import {createFixture,rpc,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";

using f=createFixture();
const hash=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const hosts=["openclaw","codex","hermes","claude"];
const names=Array.from({length:68},(_,i)=>"study-"+String(i).padStart(2,"0"));
const folders=names.map((name,i)=>"journal-"+String(90-i));
const identities=[];
for(const [i,name] of names.entries()){
  const extra=i%4?"drawing":"regional";
  const record=f.add(name,"Classify "+extra+" maps. Use when sorting material for "+name+". Not for sale.",
    "Read the journal for "+name+".","metadata:\n  type: research-knowledge\n",folders[i]);
  identities.push([name,createHash("sha256").update(record.body).digest("hex")]);
}
const bounds=[[0,32],[17,49],[35,67],[5,37]];
const cases=[...hosts.map((host,i)=>[host,...bounds[i]]),["openclaw",21,30],["codex",38,45],["openclaw",0,32],["claude",7,24]];
const calls=[];
const provider=createServer(async(req,res)=>{
  let raw="";
  for await(const part of req)raw+=part;
  const body=JSON.parse(raw);
  const keys=Object.keys(body.questions.pick_a.criteria);
  const states=Object.keys(body.state.skills);
  const provided=Object.keys(body.questions.pick_b.criteria);
  calls.push({keys,states,provided,hash:hash(body)});
  res.end(JSON.stringify(fixtureAnswer(body,{skill:keys[0]})));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
const message="Classify regional maps and sort this material.";
async function start(kind,rosetta,label){
  const app=await f.instance(kind,kind+"-"+rosetta+"-"+label);
  const key=join(app.dir,"provider.key");
  writeFileSync(key,"synthetic",{mode:0o600});
  writeFileSync(join(app.dir,"preload.json"),JSON.stringify({
    provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:url,compact:true,shortlist:true,progressive:true,codex:true
  }),{mode:0o600});
  await app.start(rosetta?{THEHIVECOMB_ROSETTA:"1"}:{});
  return app;
}
async function run(app,i,rosetta){
  const [host,lo,hi]=cases[i];
  await app.scope(folders.slice(lo,hi),host);
  const expected=names.slice(lo,hi);
  const offset=calls.length;
  const params={message,session_id:"session-"+i,run:"run",preload:host==="codex"?"auto":"only",_meta:{[view]:{agent:"worker",...(host==="hermes"?{only:identities.slice(lo,hi),model_invocable:true}:{})}}};
  const {code,json}=await app.request(rpc("theangryskills/hint",params),{host});
  assert.equal(code,200,host);
  const fresh=calls.slice(offset);
  if(host==="hermes"&&!rosetta){
    assert.equal(fresh.length,0);
    assert(!json.result.skill&&!json.result.text);
    assert.equal(json.result.reason,"preload_not_configured");
    return {reason:json.result.reason};
  }
  assert.equal(fresh.length,1,host+" "+i+" "+JSON.stringify(json.result).slice(0,100));
  const {keys,states,provided,hash}=fresh[0];
  for(const field of [keys,states,provided])assert.deepEqual([...field].sort(),expected,host);
  const {action,skill,why,status,text}=json.result;
  assert.equal(skill,keys[0],host);
  assert(text?.includes("Read the journal for "+skill+"."),host);
  return {hash,action,skill,why,status,text};
}
try{
  for(const rosetta of [false,true]){
    const results={};
    for(const kind of ["node","blood"]){
      const shared=await start(kind,rosetta,"shared");
      const rows=[];
      try{
        for(let i=0;i<cases.length;i++)rows.push(await run(shared,i,rosetta));
        await shared.scope([],"openclaw");
        const offset=calls.length;
        const params={message,session_id:"deny",run:"run",preload:"only",_meta:{[view]:{agent:"worker"}}};
        const {code,json}=await shared.request(rpc("theangryskills/hint",params));
        assert.equal(code,200);
        assert.equal(calls.length,offset);
        assert(!json.result.skill&&!json.result.text);
      }finally{await shared.stop();}
      for(let i=0;i<cases.length;i++){
        const fresh=await start(kind,rosetta,i);
        try{assert.deepEqual(rows[i],await run(fresh,i,rosetta),kind+" "+cases[i][0]+" "+i);}
        finally{await fresh.stop();}
      }
      results[kind]=rows;
    }
    assert.deepEqual(results.blood,results.node);
    console.log("Matched",cases.length,"shared vs fresh views per gateway,",hosts.length,"enrollments and empty scope,",rosetta?"rosetta":"standard");
  }
}finally{
  provider.closeAllConnections();
  provider.close();
}

import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:http";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {writeFileSync,mkdirSync} from "node:fs";
import {createFixture,populate,rpc,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";

using f=createFixture();
populate(f);
const key="disposable-provider";
let pending=null, requests=0;
const server=createServer(async(req,res)=>{
  assert.equal(req.headers.authorization,"Bearer "+key);
  let raw="";
  for await (const chunk of req)raw+=chunk;
  const data=JSON.parse(raw);
  requests++;
  const send=()=>res.end(JSON.stringify(fixtureAnswer(data,{})));
  if(!pending) {send();return;}
  const token=pending;
  res.on("close",()=>{token.closed=true;});
  token.sent=true;
  token.send=send;
});
server.listen(0,"127.0.0.1");
await once(server,"listening");
const url="http://127.0.0.1:"+server.address().port;
const records={};
const waitFor=async(check,limit)=>{
  const t=performance.now();
  while(!check() && performance.now()-t<limit)await delay(5);
  return !!check();
};
async function run(kind,reuse=true) {
  const app=await f.instance(kind,kind+(reuse?"-enabled":"-disabled"));
  const keyFile=join(app.dir,"provider.key");
  writeFileSync(keyFile,key,{mode:0o600});
  writeFileSync(join(app.dir,"preload.json"),JSON.stringify({provider:"typesafe",key_file:keyFile,model:"jev-1.0.0",base_url:url,compact:true,...reuse?{reuse:true}:{}}),{mode:0o600});
  const input=rpc("theangryskills/hint",{message:"Review the support tickets, prioritizing urgent issues.",preload:"only",session_id:"cancelled",run:"t",context_id:"one",_meta:{[view]:{agent:"worker"}}});
  await app.start();
  try {
    pending={};
    const controller=new AbortController();
    const before=requests;
    const client=fetch(app.url(),{method:"POST",headers:{authorization:"Bearer "+f.credentials.openclaw.token,"content-type":"application/json"},body:JSON.stringify(input),signal:controller.signal});
    const result=assert.rejects(client,{name:"AbortError"});
    assert(await waitFor(()=>pending.sent,2000));
    controller.abort();
    await result;
    const cancelled=await waitFor(()=>pending.closed,350);
    const ping=await app.request(rpc("ping"),{host:"codex"});
    assert.deepEqual(ping.json.result,{});
    pending.send();
    pending=null;
    await delay(120);
    const retry=await app.request(input);
    assert.equal(retry.json.result.skill,"issue-triage");
    const repeat=await app.request(input);
    assert(!JSON.stringify(repeat).includes("First identify the customer"));
    const ledger=()=>app.db(db=>db.prepare("SELECT delivered FROM skill_activation WHERE session_id='cancelled' ORDER BY rowid").all().map(row=>row.delivered));
    await delay(100);
    const deliveries=ledger();
    assert.equal(deliveries.filter(Boolean).length,1);
    const count=requests-before;
    if(kind==="blood" && reuse){
      assert.equal(count,1,"already submitted reusable selection was lost");
      assert.equal(cancelled,false);
    }
    if(kind==="blood" && !reuse)assert(cancelled,"Uncacheable call should release its slot");
    return {cancelled,requests:count,deliveries,after:repeat.json.result.why??repeat.json.result.reason};
  } finally {pending?.send?.();pending=null;await app.stop();}
}
try {
  for(const kind of process.argv.includes("--reference")?["node"]:["node","blood"]) {
    records[kind]=await run(kind);
    console.log(kind,records[kind]);
  }
  if(records.blood) {
    records.noReuse=await run("blood",false);
    assert.deepEqual(records.noReuse.deliveries,[1]);
    console.log("no reuse",records.noReuse);
  }
} finally {server.closeAllConnections();server.close();}
if(records.blood)assert.deepEqual(records.blood,records.node);
if(process.env.COMB_EVIDENCE) {
  mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
  writeFileSync(join(process.env.COMB_EVIDENCE,"disconnect.json"), JSON.stringify(records,null,2)+"\n");
}

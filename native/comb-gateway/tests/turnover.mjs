import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {createFixture,populate,rpc,tool,view} from "./fixture.mjs";

import {createServer} from "node:http";
import {once} from "node:events";
import {fixtureAnswer} from "./answers.mjs";

async function eviction(app){
  let calls=0;
  const provider=createServer(async(req,res)=>{
    assert.equal(req.headers.authorization,"Bearer ephemeral");
    let raw="";
    for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw);
    assert("issue-triage" in body.questions.pick_a.criteria);
    calls++;
    res.end(JSON.stringify(fixtureAnswer(body,{})));
  });
  provider.listen(0,"127.0.0.1");
  await once(provider,"listening");
  try{
    const key=join(app.dir,"provider.key");
    writeFileSync(key,"ephemeral",{mode:0o600});
    const config={provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:"http://127.0.0.1:"+provider.address().port};
    writeFileSync(join(app.dir,"preload.json"),JSON.stringify(config),{mode:0o600});
    const meta=i=>({session_id:"s-"+i,context_id:"one",run:"t",tool_call_id:"extra-"+i,[view]:{agent:"operator"}});
    async function check(i,seen){
      const params={message:"Review the support tickets, prioritizing urgent issues.",preload:"only",selection_only:true,
        session_id:"s-"+i,context_id:"one",run:"t",seen:{loaded:["issue-triage"]},_meta:{[view]:{agent:"operator"}}};
      const n=calls;
      const reply=await app.request(rpc("theangryskills/hint",params));
      assert.equal(calls,n+1);
      const result=reply.json.result;
      assert.equal(result.text,null);
      if(seen)assert.equal(result.why,"already_preloaded","should retain "+i);
      else {
        assert.equal(result.skill,"issue-triage","should evict "+i);
        assert.equal(result.selection_only,true);
      }
    }
    const first=warm+count-5000;
    await check(first,true);
    await check(first-1,false);
    for(const i of [first,warm+count]) {
      const loaded=await app.request(tool("load",{name:"issue-triage"},{_meta:meta(i)}));
      assert.equal(loaded.json.result.structuredContent.body,issue.body);
    }
    await check(first,true);
    await check(first+1,false);
    await check(first+2,true);
    assert.equal(calls,5);
  } finally {provider.closeAllConnections();provider.close();}
}

const hash=x=>createHash("sha256").update(x).digest("hex");
const alternative=process.env.COMB_ALTERNATE;
const binary=resolve(process.env.COMB_BINARY??"out/comb-gateway");
const digest=hash(readFileSync(binary));
const previous=alternative?hash(readFileSync(alternative)):null;
const rounds=Number(process.argv[2]??3);
assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=10);
const warm=5200,count=600;
const rows=[];
const quantile=(a,q)=>a.slice().sort((x,y)=>x-y)[Math.ceil(q*a.length)-1];
using f=createFixture();
const issue=populate(f);
async function* run(kind,pair) {
  const app=await f.instance(kind==="node"?"node":"blood",kind+"-"+pair);
  process.env.COMB_BINARY=kind==="old"?alternative:binary;
  try {await app.start();}finally{process.env.COMB_BINARY=binary;}
  const times=[];
  try {
    yield "ready";
    for(let i=0;i<warm+count;i++){
      const load=tool("load",{name:"issue-triage"},{_meta:{session_id:"s-"+i,context_id:"one",run:"t",tool_call_id:"a-"+i,[view]:{agent:"operator"}}});
      const t=process.hrtime.bigint();
      const reply=await app.request(load);
      if(i>=warm){
        const sent=process.hrtime.bigint();
        const ping=await app.request(rpc("ping"));
        const done=process.hrtime.bigint();
        times.push({load:Number(sent-t),ping:Number(done-sent),total:Number(done-t)});
        assert.deepEqual(ping.json.result,{});
      }
      assert.equal(reply.json.result.structuredContent.body,issue.body);
      yield i;
    }
    await eviction(app);
  } finally {await app.stop();}
app.db(db=>{
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    assert.equal(db.prepare("SELECT count(*) n FROM skill_use").get().n,warm+count+2);
    const x=db.prepare("SELECT count(*) n, count(DISTINCT session_id) s FROM skill_activation WHERE delivered=1 AND agent='operator' AND skill_id='issue-triage'").get();
    assert.equal(x.n,warm+count+2);
    assert.equal(x.s,warm+count+1);
  });
  rows.push({kind,pair,times});
  console.log(kind,pair,"p50 and p95 in us",...["load","ping","total"].map(k=>[.5,.95].map(q=>Math.round(quantile(times.map(t=>t[k]),q)/1000))));
}
for(let pair=0;pair<rounds;pair++){
  const runners=[run(alternative?"old":"node",pair),run("blood",pair)];
  const order=i=>(i+pair)%2?[...runners].reverse():runners;
  try {
    for(const g of order(0))assert.equal((await g.next()).value,"ready");
    for(let i=0;i<warm+count;i++)for(const g of order(i))assert.equal((await g.next()).value,i);
    for(const g of order(0))assert((await g.next()).done);
  } finally {await Promise.all(runners.map(r=>r.return()));}
}
assert.equal(hash(readFileSync(binary)),digest);
if(alternative)assert.equal(hash(readFileSync(alternative)),previous);
if(process.env.COMB_EVIDENCE) {
  mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
  writeFileSync(join(process.env.COMB_EVIDENCE,"turnover.json"),JSON.stringify({digest,previous,rounds,warm,count,rows},null,2)+"\n");
}

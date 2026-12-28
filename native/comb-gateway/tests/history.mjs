import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {writeFileSync,mkdirSync} from "node:fs";
import {base,createFixture,rpc,modern} from "./fixture.mjs";
const {UsageStore}=await import(pathToFileURL(join(base,"dist/src/gateway/usage.js")));
using f=createFixture();
for(const name of ["under-review","review-complete","cross-agent","separate-record"])f.add(name,"Evaluate the attached claim.","Report the result.");
const n=Number(process.env.COMB_HISTORY_ROUNDS??5);
assert(n>=1&&n<=20);
const report=[];
const apps=[await f.instance("node"),await f.instance("blood")];
const now=Date.now()-400000;
const warm=rpc("initialize",{protocolVersion:"2025-06-18"});
const target=modern("skills/list");
for(const app of apps){
 (await UsageStore.openWritable(app.dir)).close();
 const db=new DatabaseSync(join(app.dir,"usage.sqlite"));
 try{
  db.exec("BEGIN");
  const q=db.prepare("INSERT INTO skill_use(at,host,folder,hash,op,harness,agent) VALUES(?,?,?,?,?,?,?)");
  const store=(t,name,agent="person",host="codex",op="load")=>q.run(t,host,name,"synthetic",op,f.credentials[host].id,agent);
  for(let i=0;i<4999;i++)store(now-200000+i,"history-"+(i%31),"a","claude","read_resource");
  store(now,"under-review");
  store(now+100,"review-complete");
  store(now+200,"cross-agent","b");
  store(now+300,"separate-record","c");
  store(now+400,"review-complete","a","codex","read_resource");
  for(let i=0;i<25000;i++)store(now+1000+i,"unrelated-"+(i%99),"z","openclaw","read_resource");
  db.exec("COMMIT");
 } finally {db.close();}
 const store=await UsageStore.openWritable(app.dir);
 const scores=await store.skillScores({nowMs:Date.now(),harness:f.credentials.codex.id});
 assert(!scores.has("under-review"));
 assert(scores.get("review-complete")>1.9);
 assert(scores.has("cross-agent")&&scores.has("separate-record"));
 store.close();
}
for(let round=0;round<n;round++){
 for(const app of round%2?[...apps].reverse():apps){
  await app.start();
  try{
   const before=process.hrtime.bigint();
   const init=await app.request(warm,{host:"codex"});
   const middle=process.hrtime.bigint();
   const reply=await app.request(target,{host:"codex"});
   const done=process.hrtime.bigint();
   const order=reply.json.result.skills.map(s=>s.frontmatter.name);
   assert.deepEqual(order,["review-complete","separate-record","cross-agent","under-review"]);
   const digest=createHash("sha256").update(JSON.stringify([init,reply])).digest("hex");
   report.push({round,kind:app.kind,init_ns:Number(middle-before),both_ns:Number(done-before),digest});
  }finally{await app.stop();}
 }
 assert.equal(report.at(-1).digest,report.at(-2).digest);
}
if(process.env.COMB_EVIDENCE){
 mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
 writeFileSync(join(process.env.COMB_EVIDENCE,"history.json"),JSON.stringify(report,null,2));
}
for(const kind of ["node","blood"]){
 const times=report.filter(r=>r.kind===kind).map(r=>r.both_ns/1e6).sort((a,b)=>a-b);
 console.log(kind,"initialize + list on sparse history, ms",times[(n-1)>>1],n,"matches");
}

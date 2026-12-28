import assert from "node:assert/strict";
import {createHash} from "node:crypto";

import {readFileSync, writeFileSync, mkdirSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {base,createFixture} from "./fixture.mjs";
const pluginFile=process.env.COMB_PLUGIN??join(base,"integrations/openclaw/index.js");
const source=readFileSync(pluginFile);
assert.deepEqual(source,readFileSync(join(base,"integrations/openclaw/index.js")));
const {default:plugin}=await import(pathToFileURL(pluginFile));
const sha=body=>createHash("sha256").update(body).digest("hex");
const now=()=>process.hrtime.bigint();
const elapsed=start=>Number(now()-start);
const rounds=Number(process.argv[2]??1), assets=Number(process.argv[3]??8);
assert(Number.isInteger(rounds)&&rounds>0&&rounds<=20);
assert([0,2,8,32].includes(assets));
const warm=12,count=60;
const output=[];
using f=createFixture();
const data=Array.from({length:227},(_,i)=>{
 const name="verification-"+String(i).padStart(3,"0");
 const {dir,body}=f.add(name,"Inspect synthetic work item "+i+".","Return DIAGNOSTIC-"+i+".");
 const resources=Array.from({length:assets},(_,n)=>{
  const path="doc-"+n+".md";
  const body="Reference "+i+" "+n+" "+"x".repeat(2048+n);
  writeFileSync(join(dir,path),body);
  return {path,body};
 });
 const rows=[{path:"SKILL.md",body},...resources].map(e=>e.path+"\0"+sha(e.body)+"\n").sort();
 return {name,body,revision:"sha256:"+sha(rows.join(""))};
});
const pct=(times,p)=>[...times].sort((a,b)=>a-b)[Math.ceil(times.length*p)-1];
async function* run(kind,round) {
 const app=await f.instance(kind,kind+"-"+round);
 const tokenFile=join(app.dir,"token");
 writeFileSync(tokenFile,f.credentials.openclaw.token+"\n",{mode:0o600});
 await app.scope(data.map(s=>s.name));
 const start=now();
 await app.start();
 const startup_ns=elapsed(start);
 const times=[], expected=[];
 let load, footprint;
 try {
  plugin.register({
   config:{},pluginConfig:{gatewayUrl:app.url(),tokenFile,hint:false},
   registerTool(factory) {
    load=factory({agentId:"tester",sessionId:"synthetic-session",runId:"synthetic-run"}).find(t=>t.name==="vault_load");
   },on(){}
  });
  assert.equal(typeof load?.execute,"function");
  yield "ready";
  async function check(id,s,timed) {
   const t=now();
   const reply=await load.execute(id,{name:s.name});
   if(timed)times.push(elapsed(t));
   assert.equal(reply.details?.body,s.body);
   assert.equal(reply.details.resources_total,assets);
   expected.push(s);
  }
  for(let i=0;i<warm+count;i++) {
   await check("lab-call-"+i,data[(i*43+11*round)%data.length],true);
   yield i;
  }

  await app.scope([data[1].name]);
  const denied=await load.execute("deny",{name:data[0].name});
  assert.equal(denied.details.status,"not_found");
  assert.equal(denied.details.reason,"unknown_name");
  assert(!JSON.stringify(denied).includes("DIAGNOSTIC-"));
  await check("narrow",data[1],false);
  await app.scope(null);
  await check("restore",data[0],false);
  assert.equal(await app.revoke("openclaw"),true);
  await assert.rejects(load.execute("revoked",{name:data[0].name}),/refused the token.*HTTP 40[13]/);
 } finally {await app.stop();}
 const stats=app.stderr.match(/COMB_TEST_RUSAGE (\{[^\n]+})/);
 if(process.env.COMB_ACCOUNT)assert(stats);
 footprint=stats?JSON.parse(stats[1]):null;
 const receipt=app.db(db=>{
  assert.equal(db.prepare("pragma integrity_check").get().integrity_check,"ok");
  const uses=db.prepare("select folder,hash,op from skill_use where host='openclaw' and agent='tester' and op='load' and harness=? order by rowid").all(f.credentials.openclaw.id);
  const a=db.prepare("select skill_id,skill_revision,tool_call_id from skill_activation where delivered=1 and activation_source='vault_load' and revision_status='complete' order by rowid").all();
  assert.equal(db.prepare("select count(*) n from skill_use").get().n,expected.length);
  assert.equal(db.prepare("select count(*) n from skill_activation").get().n,expected.length);
  assert.equal(uses.length,expected.length);
  assert.equal(a.length,expected.length);
  assert.equal(new Set(a.map(e=>e.tool_call_id)).size,expected.length);
  for(const [i,s] of expected.entries()) {
   assert.equal(s.name,uses[i].folder);
   assert.equal(s.name,a[i].skill_id);
   assert.equal(s.revision,a[i].skill_revision);
  }
  return sha(JSON.stringify([uses,a]));
 });
 const hot_ns=times.slice(warm);
 const row={kind,round,startup_ns,cold_ns:times[0],hot_ns,footprint,receipt,loads:expected.length,denials:2};
 output.push(row);
 console.log(JSON.stringify({kind,round,assets,boot_ms:Math.round(startup_ns/1e6),cold_ms:Math.round(times[0]/1e6),p50_us:Math.round(pct(hot_ns,0.5)/1000),p95_us:Math.round(pct(hot_ns,0.95)/1000),footprint}));
}
for(let round=0;round<rounds;round++) {
 const runners=[run("node",round),run("blood",round)];
 const pair=i=>(i+round)%2===0?runners:[runners[1],runners[0]];
 try {
  for(const gen of pair(0))assert.equal((await gen.next()).value,"ready");
  for(let i=0;i<warm+count;i++)for(const gen of pair(i))assert.equal((await gen.next()).value,i);
  for(const gen of pair(0))assert((await gen.next()).done);
  assert.equal(output.at(-1).receipt,output.at(-2).receipt);
 } finally {await Promise.all(runners.map(r=>r.return()));}
}
if(process.env.COMB_EVIDENCE) {
 const dir=process.env.COMB_EVIDENCE;
 mkdirSync(dir,{recursive:true});
 writeFileSync(join(dir,"consumer-"+assets+".json"),JSON.stringify({plugin:sha(source),node:process.version,native:sha(readFileSync(process.env.COMB_BINARY??"out/comb-gateway")),rounds,assets,warm,count,skills:data.length,output},null,2)+"\n");
}

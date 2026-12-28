import {fixtureAnswer} from "./answers.mjs";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import {join} from "node:path";
import {readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync, unlinkSync} from "node:fs";
import {createFixture,populate,rpc,view} from "./fixture.mjs";
const hash=body=>createHash("sha256").update(body).digest("hex");
const real=process.argv.includes("--reference");
const flags=process.argv.includes("--rosetta");
const measure=process.argv.includes("--measure");
const logdir=process.env.COMB_EVIDENCE;
const secret="synthetic-key-for-loopback-only";
using f=createFixture();
const issue=populate(f);
f.add("campaign","Plan a new launch story. Use when drafting announcement messages. Not for responding to a bug.","Verify the channel before writing.");
f.add("large","Explain the accounting playbook.","β".repeat(8005));
const rows=[];
const providerCalls=[];
let policy;
const provider=createServer(async(req,res)=>{
 let raw="";
 for await(const b of req)raw+=b;
 const body=JSON.parse(raw);
 const spec=policy;
 providerCalls.push({url:req.url,credentials:req.headers.authorization==="Bearer "+secret?"initial":req.headers.authorization==="Bearer "+secret+"-rotated"?"rotated":"other",body,ordering:Object.fromEntries(Object.entries(body.questions??{}).map(([k,q])=>[k,Object.keys(q.criteria??{})]))});
 if(spec.delay)await new Promise(r=>setTimeout(r,spec.delay));
 res.writeHead(spec.status??200,{"content-type":"application/json"});
 res.end(spec.invalid?"not json":JSON.stringify(spec.raw??fixtureAnswer(body,spec)));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
const meta=(agent="agent_a",x={})=>({[view]:{agent,...x}});
const input={message:"Please prioritize these support tickets.",preload:"only",session_id:"s1",run:"r1",context_id:"one",_meta:meta()};
const output={};
const mode=flags?"rosetta":"standard";
try {
for(const kind of real?["node"]:["node","blood"]) {
 const app=await f.instance(kind);
 const key=join(app.dir,"provider.key");
 const path=join(app.dir,"preload.json");
 const ledger=join(app.dir,"preload.jsonl");
 const configure=(extra={})=>writeFileSync(path,JSON.stringify({provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:url,codex:true,compact:true,reuse:true,...(flags?{progressive:true,shortlist:true,portuguese:true}:{}),...extra}),{mode:0o600});
 writeFileSync(key,secret+"\n",{mode:0o600});
 configure();
 const all=[];
 const gate=(params,host)=>app.request(rpc("theangryskills/hint",params),{host});
 async function test(name,fields={},spec={},host="openclaw") {
  const offset=providerCalls.length;
  policy=spec;
  const params={...input,...fields};
  const reply=await gate(params,host);
  const calls=providerCalls.slice(offset);
  assert(!JSON.stringify(reply).includes(secret));
  const result=reply.json?.result;
  all.push({name,reply,calls});
  rows.push({kind,name,calls:calls.length,decision:result?.why??result?.reason,status:reply.code});
  return result;
 }
 await app.start({...measure?{THEHIVECOMB_DECISION_RECEIPTS:"1"}:{},...flags?{THEHIVECOMB_ROSETTA:"1",THEHIVECOMB_ROSETTA_SELECTIVE:"1",THEHIVECOMB_ROSETTA_FAST:"1"}:{}});
 try {
  await test("first");
  await test("repeated");
  await test("delegate",{delegate_id:"team"});
  await test("compacted",{context_id:"two"});
  await test("session",{session_id:"s2"});
  await test("different-agent",{_meta:meta("agent_b")});
  await test("seen",{seen:{loaded:["issue-triage"]}});
  await test("just-select",{selection_only:true,session_id:"s4",seen:{loaded:["issue-triage"]}});
  await test("new-words",{message:"Avalia e dá prioridade aos pedidos de suporte.",session_id:"s5"});
  await test("previous",{previous:"The customer cannot connect.",session_id:"s6"});
  await test("long",{message:"Accounting playbook",session_id:"s7"},{skill:"large"});
  await test("long-selection",{message:"Accounting playbook",selection_only:true,session_id:"s8"},{skill:"large"});
  await test("scheduled",{trigger:"cron"});
  await test("hide",{_meta:meta("agent_b",{only:["factura"]}),session_id:"s9"},{skill:"factura"});
  await test("empty",{_meta:meta("agent_c",{only:[]})});
  await test("ambiguous-input",{message:"Revê isto!"});
  await test("math",{message:"15 + 27?"});
  await test("boundary",{message:"Sort tickets one",session_id:"s10"},{fit:0.7,a:0.61,b:0.8});
  await test("low-pick",{message:"Sort tickets two"},{fit:0.9,a:0.6998});
  await test("low-fit",{message:"Sort tickets three"},{fit:0.2999});
  await test("uncertain",{message:"Sort tickets four"},{fit:0.3});
  await test("bad-answer",{message:"Sort tickets five"},{a:1.003});
  await test("out-of-scope-answer",{message:"Sort tickets six"},{outside:true});
  await test("partial-answer",{message:"Sort tickets seven"},{partial:true});
  await test("missing-answer",{message:"Sort tickets eight"},{raw:{answers:{}}});
  await test("invalid-response",{message:"Sort tickets nine"},{invalid:true});
  await test("provider-auth",{message:"Sort tickets ten"},{status:401});
  await test("provider-failure",{message:"Sort tickets eleven"},{status:503});
  await test("codex-auto",{preload:"auto",session_id:"codex1"},{},"codex");
  await test("codex-no-fit",{preload:"auto",message:"A neutral explanation"}, {fit:0.1},"codex");
  await test("codex-no-fit-cache",{preload:"auto",message:"A neutral explanation"},{fit:0.1},"codex");
  await test("codex-skip",{preload:"skip"},{},"codex");
  await test("claude",{session_id:"claude1"},{},"claude");
  await test("hermes-missing-identity",{session_id:"hermes1"},{},"hermes");
  for(const [tag,sha] of [["valid",hash(issue.body)],["invalid","0".repeat(64)]]) {
   await test("hermes-"+tag,{session_id:"hermes-"+tag,_meta:meta("hermes",{only:[["issue-triage",sha]],model_invocable:true})},{},"hermes");
  }
  writeFileSync(key,secret+"-rotated\n");
  await test("key-rotated",{session_id:"s11"});
  chmodSync(key,0o644);
  await test("key-permissions",{session_id:"s12"});
  chmodSync(key,0o600);
  configure({compact:false});
  await test("malformed-config",{session_id:"s13"});
  configure({compact:undefined});
  await test("full-choice",{session_id:"s14"});
  unlinkSync(path);
  await test("not-configured");
 } finally {await app.stop();}
 const decisions=(existsSync(ledger)?readFileSync(ledger,"utf8"):"").trim().split("\n").filter(Boolean).map(line=>{
   assert(!line.includes(input.message)&&!line.includes(secret));
   const {at,ms,harness,...row}=JSON.parse(line);
   assert(new Date(at).toISOString()===at&&Number.isInteger(ms)&&ms>=0);
   return row;
 });
 const activations=app.db(db=>db.prepare("SELECT host,agent,skill_id,skill_revision,activation_source,delivered FROM skill_activation ORDER BY rowid").all());
 const measurements=app.db(db=>{
   const exists=!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='decision_measurement'").get();
   assert.equal(exists,measure);
   if(!exists)return [];
   const list=db.prepare("SELECT * FROM decision_measurement ORDER BY rowid").all().map(({at,...v})=>v);
   assert(list.length>0&&list.every(v=>v.origin==="unknown"));
   return list;
 });
 output[kind]={all,decisions,activations,measurements};
 if(logdir) {
  mkdirSync(logdir,{recursive:true});
  writeFileSync(join(logdir,mode+"-"+kind+".json"),JSON.stringify(output[kind],null,2)+"\n");
 }
}
} finally {provider.closeAllConnections();provider.close();}
const ref=output.node;
console.log(mode,ref.all.length,"requests",ref.decisions.length,"ledger",ref.activations.length,"activations");
assert.equal(ref.all[0].reply.json.result.skill,"issue-triage");
assert.equal(ref.all[0].calls.length,1);
assert.equal(ref.all.find(x=>x.name==="repeated").calls.length,0);
assert.equal(ref.all.find(x=>x.name==="long").reply.json.result.why,"preload_reference");
assert.equal(ref.all.find(x=>x.name==="key-rotated").calls[0].credentials,"rotated");
if(real)console.log(rows.map(x=>x.name+"="+x.decision+"/"+x.calls).join(" "));
if(!real) {
 const fail=[];
 for(const [i,item] of ref.all.entries()) {
  for(const field of ["reply","calls"])try{assert.deepEqual(output.blood.all[i][field],item[field])}catch{fail.push(item.name+"."+field)}
 }
 for(const field of ["decisions","activations","measurements"])try{assert.deepEqual(output.blood[field],ref[field])}catch{fail.push(field)}
 if(fail.length)console.error("Differences",fail);
 assert.equal(fail.length,0);
}

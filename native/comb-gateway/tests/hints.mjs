import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {join} from "node:path";
import {mkdirSync,writeFileSync} from "node:fs";
import {createFixture,rpc,view,tool} from "./fixture.mjs";
const reference=process.argv.includes("--reference");
const flags=process.argv.includes("--rosetta");
const big=process.argv.includes("--big");
const labels=process.argv.includes("--labels");
const offList=process.argv.includes("--off-list");
const literal=process.argv.includes("--literal-undefined");
const label=(literal?"literal-":"")+(offList?"off-list-":"")+(labels?"labels-":"")+(flags?"batch":"hint")+(big?"-big":"");
const evidence=process.env.COMB_EVIDENCE;
const secret="synthetic-key-for-local-test";
using f=createFixture();
f.add("alpha","Search support logs for priority bugs. Use when triaging tickets. Not for billing.","Ask who reported the bug.\n\nUse the latest activity.");
f.add("beta","Prepare invoices in Berlin.","Check the VAT rules.");
f.add("delta","Review several SKILL.md names.","List ambiguous names.");
f.add("only-human","Manual command for invoices.","Run with consent.","disable-model-invocation: true\n");
if(literal)f.add("undefined","Check contract terms for clients.","Compare the rates against the signed order.");
if(big) for(let i=0;i<256;i++)f.add("item-"+String(i).padStart(3,"0"),"Review asset number "+i,"Open the library.");
if(labels) {
 for(const [i,n] of ["constructor","constructor-skill","toString-skill","toString","__proto__","prototype","10","2","01","omega"].entries()){
  f.add(JSON.stringify(n),"Procedure label "+i,"Inspect the target.","","collision-"+String(i).padStart(2,"0"));
 }
}
let behavior, wave=0, peak=0;
const calls=[];
const criteriaFailures=[];
const provider=createServer(async(req,res)=>{
 const spec=behavior;
 let raw="";
 for await(const b of req)raw+=b;
 const data=JSON.parse(raw);
 assert(!raw.includes("Ask who reported the bug."), "provider requests exclude skill body");
 assert(!raw.includes("Check the VAT rules."), "provider requests exclude every skill body");
 const {questions={},model}=data;
 const predict=req.url==="/v1/chat/completions";
 if (questions.fits_0) {
  const count=(raw.match(/"undefined"\s*:/g)??[]).length;
  const expected=Number(Object.hasOwn(questions.skill.criteria,"undefined"));
  if(count!==expected)criteriaFailures.push({count,expected});
 }
 const gate=!!questions.is_task;
 const uid=predict?"p":gate?"g":questions.fits_0?"r":questions.any_fits?"a":"t";
 calls.push({type:uid,url:req.url,authorized:req.headers.authorization==="Bearer "+secret,request:data,
  order:Object.fromEntries(Object.entries(questions).map(([k,v])=>[k,Object.keys(v.criteria??{})]))});
 wave++;
 peak=Math.max(peak,wave);
 const offered=Object.keys(questions.skill?.criteria??{});
 await new Promise(r=>setTimeout(r,gate?24:big&&offered.includes("alpha")?17:7));
 wave--;
 if(predict) {
  res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({skill:spec.disagree?"beta":"alpha",menu:["alpha","beta"]})}}]}));
  return;
 }
 if(spec.fail===uid) {res.writeHead(503);res.end("{}");return}
 const answers={};
 for(const [k,q] of Object.entries(questions)) {
  if(q.type==="noul") {
   const yes=k==="is_task"?!spec.neutral:k==="fits_0";
   answers[k]={type:"noul",noul:yes?0.98:0.01};
  } else if(q.type==="choice") {
   const keys=Object.keys(q.criteria);
   const choice=keys.includes("alpha")?"alpha":[...keys].sort()[0];
   if(spec.tied)keys.reverse();
   answers[k]={type:"choice",choice,probabilities:Object.fromEntries(keys.map(n=>[n,spec.tied?0.03:n===choice?0.91:0.005]))};
   if(spec.otherGroup && !questions.fits_0 && keys.length===120 && !keys.includes("alpha"))answers[k].choice="alpha";
   if(spec.offList && questions.fits_0)answers[k].choice=spec.unknown?"not-in-library":big?"item-255":"omega";
   if(spec.noProbs)delete answers[k].probabilities;
   if(spec.partial)answers[k].probabilities={[choice]:0.91};
   if(spec.foreignScores)answers[k].probabilities["not-in-library"]=spec.low ? -0.5 : 0.99;
   if(spec.twoUnknown)answers[k].probabilities["other-foreign"]=0.96;
   if(spec.literalFirst && !questions.fits_0)answers[k].probabilities.undefined=1;
   if(spec.literalLast && !questions.fits_0)answers[k].probabilities.undefined=0.93;
   if(spec.rawName) {
    answers[k].choice="prototype";
    answers[k].probabilities=questions.fits_0 ? {"prototype-skill":0.97} :
     spec.combine ? {"prototype":0.42,"prototype-skill":0.55} : {prototype:0.97};
   }
   if(spec.unknownTriage && !questions.fits_0) {answers[k].choice="not-in-library"; answers[k].probabilities={};}
   if(spec.crossGroup && !questions.fits_0 && keys.length===120 && !keys.includes("alpha")) answers[k].probabilities.alpha=0.99;
   if(spec.malformed && (!spec.triageOnly || !questions.fits_0))answers[k].choice=42;
  } else throw Error("type "+q.type);
 }
 res.end(JSON.stringify({model,answers:spec.missing?{}:answers,usage:spec.noUsage?{}:{input_tokens:427,output_tokens:22}}));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
const results={};
try {
 for(const kind of reference?["node"]:["node","blood"]) {
  const app=await f.instance(kind);
  const key=join(app.dir,"hint.key");
  writeFileSync(key,secret,{mode:0o600});
  const base={provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:url};
  const write=(name,body)=>writeFileSync(join(app.dir,name+".json"),JSON.stringify(body),{mode:0o600});
  const data=[];
  const request=async(name,spec={},params={},host="openclaw")=>{
   const offset=calls.length;
   behavior=spec;
   peak=0;
   write("hint",spec.predict?{...base,predict:{model:"sim",base_url:url+"/v1",key_file:key}}:base);
   const args={session_id:"s-"+name,context_id:"c1",run:"test",message:"Prioritize incoming support tickets.",previous:"We need to prioritize pending reports.",_meta:{[view]:{agent:"worker"}},...params};
   const reply=await app.request(rpc("theangryskills/hint",args),{host});
   const requests=calls.slice(offset);
   const keyOf=x=>x.type+"-"+(Object.keys(x.request.questions?.skill?.criteria??{})[0]??"");
   requests.sort((a,b)=>keyOf(a).localeCompare(keyOf(b)));
   assert(!JSON.stringify(reply).includes(secret));
   data.push({name,reply,requests,parallel:peak>1});
   return reply.json.result;
  };
  await app.start({THEHIVECOMB_DECISION_RECEIPTS:"1",...flags?{THEHIVECOMB_ROSETTA:"1",THEHIVECOMB_ROSETTA_SELECTIVE:"1",THEHIVECOMB_ROSETTA_FAST:"1"}:{}});
  try {
   const ok=await request("primary");
   if(kind==="node"){assert.equal(ok.skill,"alpha");assert.equal(ok.action,"hint");}
   if(literal) {
    await request("real-before-synthetic",{literalFirst:true,foreignScores:true,twoUnknown:true});
    await request("real-after-synthetic",{literalLast:true,foreignScores:true,twoUnknown:true});
   } else if(offList) {
    if(labels && !big) {
     const raw=await request("raw-name",{rawName:true});
     const mixed=await request("combined-name",{rawName:true,combine:true});
     if(!flags && kind==="node") {
      for(const actual of [raw,mixed]) {
       assert.equal(actual.skill,"prototype");
       assert.equal(actual.signals.candidates.length,1);
       assert.equal(actual.signals.candidates[0].p,0.97);
      }
     }
    }
    await request("not-a-finalist",{offList:true});
    await request("out-of-scope",{offList:true},{_meta:{[view]:{only:["alpha","beta"]}}});
    await request("unknown-finalist",{offList:true,unknown:true});
    await request("unknown-triage",{unknownTriage:true});
    await request("partial",{partial:true});
    await request("malformed",{malformed:true,triageOnly:true});
    await request("foreign-scores",{foreignScores:true});
    await request("foreign-pair",{foreignScores:true,twoUnknown:true});
    await request("foreign-predict",{foreignScores:true,predict:true});
    await request("low-foreign-scores",{foreignScores:true,low:true});
    if(big) await request("cross-group-scores",{crossGroup:true});
    if(big)await request("other-group",{otherGroup:true});
   } else if(labels) {
    const groups=data[0].requests.filter(r=>r.request.questions?.skill_r && (!big || r.order.skill.length>15));
    const options=Object.assign({},...groups.map(r=>r.request.questions.skill.criteria));
    assert.equal(Object.keys(options).filter(k=>k==="constructor-skill").length,1);
    assert(!Object.hasOwn(options,"__proto__"));
    assert(Object.hasOwn(options,"2")&&Object.hasOwn(options,"10")&&Object.hasOwn(options,"01"));
    assert(!Object.values(options).some(d=>d==="Procedure label 4"));
    await request("reversed-ties",{tied:true});
    assert.equal(options["constructor-skill"],"Procedure label 1");
    assert.equal(options["toString-skill"],"Procedure label 2");
    await request("missing-distribution",{noProbs:true});
   } else if(!big) {
    await app.request(tool("load",{name:"alpha"},{_meta:{session_id:"s-primary",context_id:"c1",run:"test",tool_call_id:"c01",[view]:{agent:"worker"}}}));
    await request("seen",{}, {seen:{loaded:["alpha"]}});
    await request("quiet",{neutral:true});
    await request("gates-first",{neutral:true},{message:"Who is Bob?",preload:"skip"});
    await request("scoped",{}, {_meta:{[view]:{only:["alpha"]}}});
    await request("claude",{}, {},"claude");
    await request("codex",{}, {},"codex");
    await request("hermes",{}, {},"hermes");
    await request("disagree",{predict:true,disagree:true});
    await request("agree",{predict:true});
    await request("missing",{missing:true});
    await request("fail-gate",{fail:"g"});
    await request("fail-rerank",{fail:"r"});
    await request("unknown-usage",{noUsage:true});
    write("preload",{...base,progressive:true});
    await request("fallback",{fail:"a"});
   }
  } finally {await app.stop();}
  const tables=app.db(db=>Object.fromEntries(["decision_measurement","hint_decision"].map(name=>[name,db.prepare("SELECT * FROM "+name+" ORDER BY rowid").all().map(row=>{
    const {at,id,ms,loaded_at,harness,...other}=row;
    if(other.signals)other.signals=JSON.parse(other.signals);
    return other;
  })])));
  results[kind]={data,tables};
  if(evidence) {
   mkdirSync(evidence,{recursive:true});
   writeFileSync(join(evidence,label+"-"+kind+".json"),JSON.stringify(results[kind],null,2)+"\n");
  }
 }
} finally {provider.closeAllConnections();provider.close();}
assert.deepEqual(criteriaFailures,[],"rerank must serialize each criterion once");
const ref=results.node;
console.log(label,ref.data.map(o=>o.name+"="+(o.reply.json.result?.why??o.reply.json.result?.reason)+"/"+o.requests.length).join(" "));
if(!reference && offList && !flags) {
 const b=results.blood;
 for(const [i,row] of b.data.entries()) {
  const expected=structuredClone(ref.data[i]);
  if(row.name==="unknown-finalist" || row.name==="out-of-scope" || (row.name==="unknown-triage" && expected.reply.json.result.signals?.pick==="undefined")) expected.reply.json.result.signals.pick=null;
  assert.deepEqual(row,expected,row.name);
  if(literal && row.name!=="primary") {
   const scores=row.reply.json.result.signals.candidates;
   assert(scores.some(c=>c.name==="undefined" && c.rerank_p>0));
   assert(scores.filter(c=>c.name===undefined).every(c=>c.rerank_p===0));
  }
  assert(!JSON.stringify(row.reply).includes("not-in-library"));
  assert(!JSON.stringify(row.reply).includes("other-foreign"));
  if(row.name==="not-a-finalist" || row.name==="unknown-finalist" || row.name==="out-of-scope") {
   const r=row.reply.json.result;
   const forbidden=row.name==="unknown-finalist"?"not-in-library":big?"item-255":"omega";
   assert(![r.skill,r.rival,...(r.leads??[])].includes(forbidden));
  }
 }
 for(const [i,row] of b.data.entries()) {
  const billable=row.requests.filter(r=>r.type!=="p").length;
  assert.equal(b.tables.decision_measurement[i].calls,billable);
  assert.equal(b.tables.decision_measurement[i].attempts,billable);
 }
 const expectedTables=structuredClone(ref.tables);
 for(const rows of Object.values(expectedTables)) for(const row of rows)
  if(row.signals?.pick==="not-in-library" || row.session_id==="s-out-of-scope" || (row.session_id==="s-unknown-triage" && row.signals?.pick==="undefined")) row.signals.pick=null;
 assert.deepEqual(b.tables,expectedTables);
 console.log("Off-list choices do not select an unoffered skill.");
} else if(!reference) {
 const errors=[];
 for(const [i,row] of ref.data.entries()) {
  for(const field of ["reply","requests","parallel"])try{assert.deepEqual(results.blood.data[i][field],row[field])}catch{errors.push(row.name+"."+field)}
 }
 for(const t of Object.keys(ref.tables))try{assert.deepEqual(results.blood.tables[t],ref.tables[t])}catch{errors.push(t)}
 if(errors.length)console.error(errors);
 assert.equal(errors.length,0);
}

import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {writeFileSync,renameSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {base,createFixture,rpc,tool,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";

const flags={THEHIVECOMB_ROSETTA:"1",THEHIVECOMB_ROSETTA_FAST:"1",THEHIVECOMB_ROSETTA_SELECTIVE:"1"};
Object.assign(process.env,flags);
delete process.env.THEHIVECOMB_ROSETTA_LOCALES;
const {writeTerms}=await import(pathToFileURL(join(base,"dist/src/vault/terms.js")));
const calls=[];
const sha=v=>createHash("sha256").update(v).digest("hex");
const provider=createServer(async(req,res)=>{
  let raw="";
  for await (const part of req)raw+=part;
  const {state,questions,model}=JSON.parse(raw);
  const names=Object.keys(questions.pick_a.criteria);
  calls.push({names,digest:sha(JSON.stringify({state,questions,model}))});
  res.end(JSON.stringify(fixtureAnswer({questions},{skill:names.includes("compass")?"compass":names[0]})));
});
using f=createFixture();
const add=(label,text="use northern star",fields="")=>f.add("compass",label,text,fields,"east");
const label="Look up the harbor navigation procedure.";
const original=add(label);
f.add("workshop","Schedule an inventory count.","Count the spare buoys.");
for(let i=0;i<225;i++)f.add("stock-"+i,"Document a museum artifact.","Measure the collection.");
const hash=sha(Buffer.from(original.body).toString("latin1")).slice(0,32);
const apps=await Promise.all(["node","blood"].map(kind=>f.instance(kind)));
const query=async(app,q,filter={})=>{
  const reply=await app.request(tool("search",{query:q},{_meta:{[view]:{agent:"worker",...filter}}}));
  assert.equal(reply.code,200);
  return reply.json.result.structuredContent.candidates;
};
async function ask(app,message,session) {
  const offset=calls.length;
  const params={message,session_id:session,run:"one",preload:"only",_meta:{[view]:{agent:"worker",model_invocable:true}}};
  const r=await app.request(rpc("theangryskills/hint",params));
  assert.equal(r.code,200);
  const {status,action,skill,why,text,reason}=r.json.result;
  return {status,action,skill,why,text,reason,calls:calls.slice(offset)};
}
const compare=async(fn)=>{
  const left=await fn(apps[0]);
  const right=await fn(apps[1]);
  assert.deepEqual(right,left);
  return left;
};
const reload=()=>delay(1100);
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
try {
  for(const app of apps){
    const local=join(app.dir,"local.key");
    writeFileSync(local,"synthetic",{mode:0o600});
    writeFileSync(join(app.dir,"preload.json"),JSON.stringify({provider:"typesafe",key_file:local,model:"jev-1.0.0",
      base_url:"http://127.0.0.1:"+provider.address().port,progressive:true,compact:true,shortlist:true}),{mode:0o600});
    await app.start(flags);
  }
  for(const phase of ["first","unchanged"]){
    if(phase!=="first")await reload();
    const search=await compare(a=>query(a,"harbor navigation"));
    assert.equal(search[0].name,"compass");
    const result=await compare(a=>ask(a,label,phase));
    assert(result.text?.includes("use northern star"));
    assert.equal(result.calls.length,1);
  }
  assert.equal((await compare(a=>query(a,"nebellicht"))).length,0);
  for(const app of apps)await writeTerms(app.dir,new Map([[hash,{terms:["nebellicht"],model:"fixture",at:0}]]));
  await reload();
  assert.equal((await compare(a=>query(a,"nebellicht")))[0].name,"compass");
  const classify=category=>{for(const app of apps)writeFileSync(join(app.dir,"types.json"),JSON.stringify({
    schema_version:"theangryskills.skill-types.v1",
    entries:{"folder:east":{category,source:"operator",model:null,at:0}}
  }),{mode:0o600});};
  classify("mobile-native");
  await reload();
  assert.equal((await compare(a=>query(a,"harbor navigation")))[0].category,"mobile-native");
  assert.equal((await compare(a=>ask(a,label,"category"))).skill,"compass");
  for(const app of apps)await app.scope([],"openclaw",["mobile-native"]);
  assert.equal((await compare(a=>query(a,"harbor navigation")))[0].name,"compass");
  classify("git-ci-release");
  await reload();
  assert.equal((await compare(a=>query(a,"harbor navigation"))).length,0);
  const recategorized=await compare(a=>ask(a,label,"recategorized"));
  assert(!JSON.stringify(recategorized).includes("compass"));
  classify("mobile-native");
  await reload();
  assert.equal((await compare(a=>query(a,"harbor navigation")))[0].name,"compass");
  for(const app of apps)await app.scope(["workshop"]);
  assert.equal((await compare(a=>query(a,"harbor navigation"))).length,0);
  const hidden=await compare(a=>ask(a,label,"restricted"));
  assert(!JSON.stringify(hidden).includes("compass"));
  for(const app of apps)await app.scope(null);
  assert.equal((await compare(a=>query(a,"nebellicht")))[0].name,"compass");
  add(label,"## Use when\nWinterlicht Hafenbogen");
  await reload();
  const oldWords="Winterlicht Hafenbogen";
  const newWords="Sommerlicht Feuerbogen";
  assert.equal((await compare(a=>query(a,oldWords)))[0]?.name,"compass");
  assert.equal((await compare(a=>query(a,newWords))).length,0);
  add(label,"## Use when\nSommerlicht Feuerbogen");
  await reload();
  assert.equal((await compare(a=>query(a,oldWords))).length,0);
  assert.equal((await compare(a=>query(a,newWords)))[0]?.name,"compass");
  const revised=await compare(a=>ask(a,label,"body-only"));
  assert(revised.text?.includes(newWords)&&!revised.text.includes(oldWords));
  add(label,"use southern star","disable-model-invocation: true\n");
  await reload();
  assert.equal((await compare(a=>query(a,"harbor navigation",{model_invocable:true}))).length,0);
  assert.equal((await compare(a=>query(a,"harbor navigation",{user_invocable:true}))).length,0);
  const manual=await compare(async a=>(await a.request(tool("load",{name:"compass"},{_meta:{[view]:{agent:"worker",user_invocable:true}}}))).json.result.structuredContent);
  assert(manual.body.includes("use southern star"));
  assert.equal((await compare(a=>query(a,"nebellicht"))).length,0);
  add(label,"use southern star");
  await reload();
  const next=await compare(a=>ask(a,label,"changed"));
  assert(next.text?.includes("use southern star")&&!next.text.includes("northern star"));
  add("Study coastal geology.","Use the current tide schedule.");
  renameSync(original.dir,join(f.vault,"west"));
  await reload();
  assert.equal((await compare(a=>query(a,"harbor navigation"))).length,0);
  const moved=await compare(a=>query(a,"coastal geology"));
  assert.equal(moved[0]?.name,"compass");
  assert.notEqual(moved[0].category,"mobile-native");
  const final=await compare(a=>ask(a,"Please help me study coastal geology.","new-folder"));
  assert(final.text?.includes("current tide schedule"));
  console.log("Matched initial state, unchanged refresh, aliases, category-only scope transitions, narrowed and restored scope, body-only Rosetta search changes, invocation policy and ordering.");
} finally {
  await Promise.all(apps.map(a=>a.stop()));
  provider.closeAllConnections();
  provider.close();
}

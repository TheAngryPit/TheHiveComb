import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {writeFileSync,readFileSync,mkdirSync,unlinkSync,chmodSync,symlinkSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {base,createFixture,rpc,tool,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";
const mod=path=>import(pathToFileURL(join(base,"dist",path+".js")));
const {bundleRevision,writeVault}=await mod("tests/fixtures/preload-env");
const {OwnerVault}=await mod("src/vault/skills");
const {writeTerms,readTerms}=await mod("src/vault/terms");
const {selectiveIndexDigest}=await mod("src/gateway/rosetta-selective");

const flags={THEHIVECOMB_ROSETTA:"1",THEHIVECOMB_ROSETTA_FAST:"1",THEHIVECOMB_ROSETTA_SELECTIVE:"1"};
Object.assign(process.env,flags);
delete process.env.THEHIVECOMB_ROSETTA_LOCALES;
const calls=[];
const provider=createServer(async(req,res)=>{
  let raw="";
  for await (const chunk of req)raw+=chunk;
  const data=JSON.parse(raw);
  const names=Object.keys(data.questions.pick_a.criteria);
  calls.push(names);
  const choice=names.includes("alpha-design")?"alpha-design":names[0];
  res.end(JSON.stringify(fixtureAnswer(data,{skill:choice})));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
const description="A library card was returned with a broken magnetic stripe.";
const message=description+" What should I do?";
const revisionHash=bytes=>createHash("sha256").update(bytes).digest("hex");
using f=createFixture();
await writeVault(f.vault,{alphaDescription:description});
const dir=join(f.vault,"alpha-design");
const revision=await bundleRevision(dir);
const alpha=readFileSync(join(dir,"SKILL.md"));
const identities=["alpha-design","beta-security"].map(name=>[name,revisionHash(readFileSync(join(f.vault,name,"SKILL.md")))]);
const results={};
async function run(kind) {
  const app=await f.instance(kind);
  const key=join(app.dir,"local.key");
  writeFileSync(key,"synthetic-key",{mode:0o600});
  writeFileSync(join(app.dir,"preload.json"),JSON.stringify({provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:url,progressive:true,codex:true}),{mode:0o600});
  const owner=new OwnerVault(f.vault,undefined,()=>readTerms(app.dir),true);
  await owner.refresh(true);
  const skill=owner.all().find(s=>s.name==="alpha-design");
  const terms=["broken magnetic stripe","returned library card","replace broken library card","cartão de biblioteca","Magnetstreifen beschädigt"];
  await writeTerms(app.dir,new Map([[skill.hash,{terms,model:"fixture",at:0}]]));
  await owner.refresh(true);
  const index=owner.selectiveRows();
  const consent={version:1,hashes:[revision],selectiveIndices:[selectiveIndexDigest(index)]};
  const file=join(app.dir,"rosetta-advisory.json");
  const approve=data=>writeFileSync(file,JSON.stringify(data),{mode:0o600});
  const out=[];
  const request=async(label,phrase=message,host="openclaw",meta={})=>{
    const from=calls.length;
    const params={message:phrase,preload:host==="codex"?"auto":"only",session_id:label,context_id:"independent",_meta:meta};
    const reply=await app.request(rpc("theangryskills/hint",params),{host});
    const result=reply.json.result;
    out.push({label,reply,questions:calls.slice(from)});
    return result;
  };
  await app.start(flags);
  try {
    approve(consent);
    const local=await request("exact");
    assert.equal(local.skill,"alpha-design");
    assert.equal(local.calls,0);
    assert.equal(out[0].questions.length,0);
    for(const host of ["codex","claude","hermes"]) {
      await request(host,message,host,host==="hermes"?{[view]:{only:identities,model_invocable:true}}:{});
    }
    await request("partial","A library card was returned with a broken stripe. What should I do?");
    await request("changed-view",message,"openclaw",{[view]:{only:["beta-security"]}});
    for(const [label,query] of [["PT","cartão de biblioteca"],["DE","Magnetstreifen beschädigt"]]) {
      const row=await app.request(tool("search",{query}));
      assert(JSON.stringify(row).includes("alpha-design"));
      out.push({label,reply:row,questions:[]});
    }
    for(const [label,data] of [
      ["revision-only",{version:1,hashes:consent.hashes}],
      ["older-index",{...consent,selectiveIndices:[selectiveIndexDigest(index.slice(0,1))]}],
      ["incorrect-revision",{...consent,hashes:["sha256:"+"0".repeat(64)]}],
      ["unknown-version",{...consent,version:2}],
      ["malformed-index",{...consent,selectiveIndices:[...consent.selectiveIndices,"bad"]}],
    ]) {
      approve(data);
      await request(label);
    }
    approve(consent);
    chmodSync(file,0o644);
    await request("not-private");
    chmodSync(file,0o600);
    unlinkSync(file);
    await request("no-consent");
    approve(consent);
    const resource=join(dir,"extra.md");
    writeFileSync(resource,"A new condition.");
    try {await request("extra-condition");} finally {unlinkSync(resource);}
    const broken=join(f.vault,"unreadable");
    symlinkSync(join(f.vault,"missing"),broken);
    try {
      writeFileSync(join(dir,"SKILL.md"),alpha);
      await request("incomplete-scan");
    } finally {unlinkSync(broken);}
  } finally {await app.stop();}
  return out;
}
try{
  for(const kind of process.argv.includes("--reference")?["node"]:["node","blood"]){
    results[kind]=await run(kind);
    console.log(kind,results[kind].map(row=>row.label+"="+row.questions.length).join(" "));
    if(process.env.COMB_EVIDENCE) {
      mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
      writeFileSync(join(process.env.COMB_EVIDENCE,"approvals-"+kind+".json"),JSON.stringify(results[kind],null,2)+"\n");
    }
  }
} finally {provider.closeAllConnections();provider.close();}
if(results.blood)assert.deepEqual(results.blood,results.node);

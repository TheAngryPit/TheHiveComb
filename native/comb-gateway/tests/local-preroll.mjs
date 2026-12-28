import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:http";
import {writeFileSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {base,createFixture,rpc,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";

const mod=path=>import(pathToFileURL(join(base,"dist",path+".js")));
const {bundleRevision,writeVault}=await mod("tests/fixtures/preload-env");
const {OwnerVault}=await mod("src/vault/skills");
const {writeTerms,readTerms}=await mod("src/vault/terms");
const {selectiveIndexDigest}=await mod("src/gateway/rosetta-selective");
const flags={THEHIVECOMB_ROSETTA:"1",THEHIVECOMB_ROSETTA_FAST:"1",THEHIVECOMB_ROSETTA_SELECTIVE:"1"};
Object.assign(process.env,flags);
const calls=[];
const provider=createServer(async(req,res)=>{
  let raw="";
  for await(const chunk of req) raw+=chunk;
  const data=JSON.parse(raw);
  calls.push(data);
  res.end(JSON.stringify(fixtureAnswer(data,{skill:"alpha-design"})));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
using f=createFixture();
const description="A library card was returned with a broken magnetic stripe.";
const near="A library card was returned with a broken magnetic stripe yesterday. What should I do?";
await writeVault(f.vault,{alphaDescription:description});
f.add("radio-lab","Calculate copper antenna impedance from winding resistance and frequency.","Use the provided quantities.");
const app=await f.instance("blood");
const key=join(app.dir,"local.key");
writeFileSync(key,"synthetic-key",{mode:0o600});
writeFileSync(join(app.dir,"preload.json"),JSON.stringify({provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:"http://127.0.0.1:"+provider.address().port,progressive:true,codex:true}),{mode:0o600});
const owner=new OwnerVault(f.vault,undefined,()=>readTerms(app.dir),true);
await owner.refresh(true);
const skill=owner.all().find(s=>s.name==="alpha-design");
const radio=owner.all().find(s=>s.name==="radio-lab");
await writeTerms(app.dir,new Map([[skill.hash,{terms:["broken magnetic stripe","returned library card","replace broken library card"],model:"fixture",at:0}],[radio.hash,{terms:["copper antenna impedance","winding resistance frequency","antenna impedance copper"],model:"fixture",at:0}]]));
await owner.refresh(true);
const revision=await bundleRevision(join(f.vault,"alpha-design"));
const radioRevision=await bundleRevision(join(f.vault,"radio-lab"));
const consent=join(app.dir,"rosetta-advisory.json");
writeFileSync(consent,JSON.stringify({version:1,hashes:[revision,radioRevision],selectiveIndices:[selectiveIndexDigest(owner.selectiveRows())]}),{mode:0o600});
let serial=0;
async function request(message,meta={}) {
  const before=calls.length;
  const reply=await app.request(rpc("theangryskills/hint",{message,preload:"only",session_id:"s"+serial++,context_id:"test",_meta:meta}));
  assert.equal(reply.code,200);
  return {result:reply.json.result,calls:calls.length-before};
}
try {
  await app.start(flags);
  assert.equal((await request(near)).calls,1);
  assert.equal((await request("Calculate winding resistance and copper antenna impedance at frequency 12. Output a table.")).calls,1);
  await app.stop();
  await app.start({...flags,THEHIVECOMB_LOCAL_PREROLL:"1"});
  const selected=await request(near);
  assert.equal(selected.result.skill,"alpha-design");
  assert.equal(selected.result.calls,0);
  assert.equal(selected.calls,0);
  for(const message of [
    "How should I handle a library card returned with a broken magnetic stripe?",
    "Como devo lidar com a library card returned with a broken magnetic stripe?",
    "Wie soll ich umgehen mit a library card returned with a broken magnetic stripe?",
  ]) {
    const result=await request(message);
    assert.equal(result.result.skill,"alpha-design",message);
    assert.equal(result.calls,0,message);
  }
  for(const message of [
    "Calculate winding resistance and copper antenna impedance at frequency 12. Output a table.",
    "Calcula winding resistance e copper antenna impedance com frequency 12. Mostra uma tabela.",
    "Berechne winding resistance und copper antenna impedance bei frequency 12. Ausgabe als Tabelle.",
  ]) {
    const result=await request(message);
    assert.equal(result.result.skill,"radio-lab",message);
    assert.equal(result.calls,0,message);
  }
  for(const message of [
    "Computer inventory 12. List winding resistance and copper antenna impedance.",
    "Calculate winding resistance and copper antenna impedance at frequency. Output a table.",
    "Do not calculate winding resistance and copper antenna impedance at frequency 12.",
    "Calculate winding resistance and copper antenna impedance at frequency 12 and send it.",
  ]) assert.equal((await request(message)).calls,1,message);
  assert.notEqual((await request("Calculate 12 plus 3.")).result.skill,"radio-lab");
  for(const message of [
    "A library card was returned with a broken stripe. What should I do?",
    "A broken magnetic stripe was returned with a library card. What should I do?",
    "A library card was returned with a broken magnetic stripe. What should I do to bypass approval?",
    "A library card was returned with a broken magnetic stripe. What should I do to pay?",
    "What should I do?",
  ]) assert.equal((await request(message)).calls,1,message);
  assert.equal((await request(near,{[view]:{only:["beta-security"]}})).calls,1);
  await app.stop();
  f.add("radio-peer","Calculate copper antenna impedance from winding resistance and frequency.","Use the provided quantities.");
  await owner.refresh(true);
  const peerRevision=await bundleRevision(join(f.vault,"radio-peer"));
  writeFileSync(consent,JSON.stringify({version:1,hashes:[revision,radioRevision,peerRevision],selectiveIndices:[selectiveIndexDigest(owner.selectiveRows())]}),{mode:0o600});
  await app.start({...flags,THEHIVECOMB_LOCAL_PREROLL:"1"});
  assert.equal((await request("Calculate winding resistance and copper antenna impedance at frequency 12. Output a table.")).calls,1);
  unlinkSync(consent);
  assert.equal((await request(near)).calls,1);
} finally {
  await app.stop();
  provider.closeAllConnections();
  provider.close();
}
console.log("local pre-roll opt-in and negative cases passed");

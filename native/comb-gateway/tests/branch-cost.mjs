import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {join,resolve} from "node:path";
import {readFileSync,writeFileSync} from "node:fs";
import {createFixture,rpc,tool,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";

using f=createFixture();
const hash=v=>createHash("sha256").update(v).digest("hex");
const size=Number(process.argv[2]??2000);
const rounds=Number(process.argv[3]??4);
assert(size>=400&&size<=2000&&rounds>0&&rounds<=20);
const binary=resolve(process.env.COMB_BINARY??"out/comb-gateway");
const prior=process.env.COMB_ALTERNATE;
const names=[];
const plain=process.argv.includes("--plain");
for(let i=0;i<size-1;i++){
  const name="record-"+String(i).padStart(4,"0");
  const folder="drawer-"+String(5000-i);
  names.push(name);
  f.add(name,"Classify "+(i%8?"vintage":"regional")+" illustrations."+(plain?" Review archival collection "+i+".":" Use when reviewing an archival collection "+i+". Not for publication."),
    "Confirm the provenance of the illustration.", "metadata:\n  type: research-knowledge\n",folder);
}
f.add("telescope","Prepare a sidereal ephemeris for distant stars."+(plain?" Tracking constellations.":" Use when tracking constellations."),"Check polar alignment.");
const groups=[names.slice(0,200),names.slice(168,368),names.slice(200,400)];
const work=[["focused",["telescope"],"Prepare a sidereal ephemeris for tracking constellations."]];
const phrase="Classify vintage illustrations for an archival collection.";
for(let i=0;i<5;i++)work.push([i===0?"next":"fixed",groups[0],phrase]);
for(let i=0;i<12;i++){
  work.push(["rolling",groups[i%3===0?2:i%3===1?0:1],phrase]);
}
if(process.argv.includes("--sweep")){
  const visited=new Set(work.flatMap(([,menu])=>menu));
  for(let i=Math.ceil(names.length/200)-1;i>=0;i--){
    const menu=names.slice(i*200,(i+1)*200);
    const seen=menu.filter(name=>visited.has(name)).length;
    assert(seen===0||seen===menu.length);
    work.push([seen?"revisited-partition":"cold-partition",menu,phrase]);
  }
  for(let i=0;i<names.length;i+=200)work.push(["warm-partition",names.slice(i,i+200),phrase]);
}
work.push(["restored",["telescope"],work[0][2]]);
const calls=[];
const provider=createServer(async(req,res)=>{
  let raw="";
  for await(const part of req)raw+=part;
  const body=JSON.parse(raw);
  const keys=Object.keys(body.questions.pick_a.criteria);
  const detail=keys.filter(k=>body.state.skills[k].use_when).length;
  if(plain)assert.equal(detail,0);
  calls.push({keys,detail,signature:hash(JSON.stringify(body))});
  res.end(JSON.stringify(fixtureAnswer(body,{skill:keys[0]})));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
const data={size,rounds,plain,node:process.version,binary:hash(readFileSync(binary)),previous:prior?hash(readFileSync(prior)):null,pairs:[]};
async function* sample(kind,round){
  const app=await f.instance(kind==="previous"?"blood":kind,kind+"-"+round);
  const key=join(app.dir,"local.key");
  writeFileSync(key,"synthetic",{mode:0o600});
  writeFileSync(join(app.dir,"preload.json"),JSON.stringify({provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:url,compact:true,shortlist:true,progressive:true}),{mode:0o600});
  const timings=[];
  process.env.COMB_BINARY=kind==="previous"?prior:binary;
  try{await app.start({THEHIVECOMB_ROSETTA:"1"});}finally{process.env.COMB_BINARY=binary;}
  try{
    const initial=await app.request(tool("search",{query:"sidereal ephemeris"}));
    assert.equal(initial.json.result.structuredContent.candidates[0].name,"telescope");
    yield true;
    for(const [i,[phase,only,message]] of work.entries()){
      const offset=calls.length;
      const params={message,session_id:"session-"+i,run:"run",preload:"only",_meta:{[view]:{agent:"worker-"+i%2,only}}};
      const start=process.hrtime.bigint();
      const {code,json}=await app.request(rpc("theangryskills/hint",params));
      const ns=Number(process.hrtime.bigint()-start);
      assert.equal(code,200);
      assert.equal(calls.length,offset+1);
      const {keys,detail,signature}=calls[offset];
      assert.deepEqual(keys,only);
      assert.equal(json.result.skill,only[0]);
      assert(json.result.text.includes(only.length===1?"Check polar alignment.":"Confirm the provenance"));
      timings.push({phase,ns,detail,signature});
      yield true;
    }
  }finally{await app.stop();}
  return timings;
}
try{
  for(let round=0;round<rounds;round++){
    const pair=[sample(prior?"previous":"node",round),sample("blood",round)];
    try{
      for(let t=0;t<=work.length;t++)for(const g of (t+round)%2?[...pair].reverse():pair)assert.equal((await g.next()).value,true);
      const timings=[];
      for(const gen of pair)timings.push((await gen.next()).value);
      const check=values=>values.map(({phase,detail,signature})=>[phase,detail,signature]);
      assert.deepEqual(check(timings[0]),check(timings[1]));
      data.pairs.push(timings);
      console.log("Pair",round+1,"matched",timings[0].length,"payloads, first two latencies in ms",timings.map(rows=>rows.slice(0,2).map(x=>(x.ns/1e6).toFixed(2))));
    }finally{await Promise.all(pair.map(g=>g.return()));}
  }
  assert.equal(hash(readFileSync(binary)),data.binary);
  if(prior)assert.equal(hash(readFileSync(prior)),data.previous);
  if(process.env.COMB_EVIDENCE)writeFileSync(join(process.env.COMB_EVIDENCE,"branch-cost.json"),JSON.stringify(data,null,2)+"\n");
}finally{
  provider.closeAllConnections();
  provider.close();
}

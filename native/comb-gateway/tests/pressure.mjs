import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {mkdirSync,writeFileSync,readFileSync} from "node:fs";
import {join} from "node:path";
import {createFixture,rpc,tool,view} from "./fixture.mjs";
const n=Number(process.argv[2]??1024);
const rounds=Number(process.argv[3]??2);
assert(Number.isInteger(n)&&n>=200&&n<=2000);
assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=20);
const sha=b=>createHash("sha256").update(b).digest("hex");
using f=createFixture();
const folders=Array.from({length:n},(_,i)=>"reference-"+String(i).padStart(4,"0"));
const chosen=folders.at(-1);
for(const [i,name] of folders.entries()) {
  const subject=name===chosen?"Reschedule dental exams. Use when patients miss the appointment.":"Add a page to the report inventory.";
  f.add(name,subject,"Return result for record "+i+".");
}
const key="fixture-eval";
const calls=[];
const provider=createServer(async(req,res)=>{
  let raw="";
  for await (const chunk of req)raw+=chunk;
  const {questions,model}=JSON.parse(raw);
  assert.equal(req.headers.authorization,"Bearer "+key);
  calls.push(sha(JSON.stringify({model,questions,state:JSON.parse(raw).state})));
  const answers={};
  for(const [k,q] of Object.entries(questions)) {
    if(q.type==="noul") {
      answers[k]={type:"noul",noul:["is_task","fits_0"].includes(k)?0.98:0.01};
    } else {
      const keys=Object.keys(q.criteria);
      const choice=keys.includes(chosen)?chosen:keys.sort()[0];
      answers[k]={type:"choice",choice,probabilities:Object.fromEntries(keys.map(s=>[s,s===choice?(s===chosen?0.98:0.64):0.001]))};
    }
  }
  res.end(JSON.stringify({model,answers,usage:{input_tokens:700,output_tokens:8}}));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
const rows=[];
const alternate=process.env.COMB_ALTERNATE;
const binary=process.env.COMB_BINARY;
const kinds=alternate?["former","blood"]:["node","blood"];
const warm=3,count=12,total=warm+count;
const percentile=(xs,p)=>[...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*p)-1];
async function* run(kind,pair) {
  const app=await f.instance(kind==="node"?"node":"blood",kind+"-"+pair);
  const apiKey=join(app.dir,"local.key");
  writeFileSync(apiKey,key,{mode:0o600});
  writeFileSync(join(app.dir,"hint.json"),JSON.stringify({provider:"typesafe",key_file:apiKey,model:"jev-1.0.0",base_url:url}),{mode:0o600});
  await app.scope(folders);
  process.env.COMB_BINARY=kind==="former"?alternate:binary;
  try {await app.start();} finally {process.env.COMB_BINARY=binary;}
  const phases={search:[],filter:[],load:[],hint:[]};
  const contracts=[];
  try {
    yield "ready";
    for(let i=0;i<total;i++) {
      const req=rpc("theangryskills/hint",{session_id:"s-"+i,run:"r",message:"Can you help me reschedule a missed dental exam?",preload:"skip"});
      const query={query:"dental exams appointment"};
      const queries={
        search:tool("search",query),
        filter:tool("search",query,{_meta:{[view]:{only:folders,except:folders.slice(0,Math.floor(n/3))}}}),
        load:tool("load",{name:chosen})
      };
      if(i<6)queries.hint=req;
      for(const [tag,arg] of Object.entries(queries)){
        const before=calls.length;
        const t=process.hrtime.bigint();
        const response=await app.request(arg);
        const elapsed=Number(process.hrtime.bigint()-t);
        assert.equal(response.code,200);
        const result=response.json.result;
        if(tag==="hint")assert.equal(result.skill,chosen,kind+" "+JSON.stringify(result).slice(0,180));
        else if(tag==="load")assert.equal(result.structuredContent.name,chosen);
        else {
          assert.equal(result.structuredContent.candidates[0].name,chosen);
          assert.equal(result.structuredContent.total_skills,tag==="filter"?n-Math.floor(n/3):n);
        }
        contracts.push(JSON.stringify([tag,result,calls.slice(before).sort()]));
        if(i>=(tag==="hint"?1:warm))phases[tag].push(elapsed);
      }
      yield i;
    }
  } finally {await app.stop();}
  const metrics=app.stderr.match(/COMB_TEST_RUSAGE (\{[^\n]+})/);
  const footprint=metrics?JSON.parse(metrics[1]):null;
  const medians=Object.fromEntries(Object.entries(phases).map(([name,times])=>[name,Math.round(percentile(times,.5)/1000)]));
  rows.push({kind,pair,phases,footprint,medians,proof:sha(contracts.join("\n"))});
  console.log(kind,pair,JSON.stringify(medians),JSON.stringify(footprint));
}
try {
  for(let round=0;round<rounds;round++){
    const pair=kinds.map(k=>run(k,round));
    const ordered=i=>(i+round)%2?[...pair].reverse():pair;
    try {
      for(const gen of ordered(0))assert.equal((await gen.next()).value,"ready");
      for(let i=0;i<total;i++)for(const gen of ordered(i))assert.equal((await gen.next()).value,i);
      for(const gen of ordered(0))assert((await gen.next()).done);
    } finally {await Promise.all(pair.map(gen=>gen.return()));}
    assert.equal(rows.at(-2).proof,rows.at(-1).proof);
  }
} finally {
  provider.closeAllConnections();provider.close();
  if(process.env.COMB_EVIDENCE) {
    mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
    const result={kinds,n,rounds,node:process.version,binary:sha(readFileSync(binary)),previous:alternate?sha(readFileSync(alternate)):null,rows};
    writeFileSync(join(process.env.COMB_EVIDENCE,"pressure-"+n+".json"),JSON.stringify(result,null,2)+"\n");
  }
}

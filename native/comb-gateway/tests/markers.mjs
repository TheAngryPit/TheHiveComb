import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import {join} from "node:path";
import {writeFileSync} from "node:fs";
import {createFixture,rpc,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";

using f=createFixture();
const hash=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const descriptions=[
  "Study the lantern. Use when guiding climbers. Not for boats.",
  "Study the lantern.Use when\tvisibility is poor.Not for daytime.",
  "Study the lantern. Use whenX a cave Use when outside. Not forX any other Not for anyone else.",
  "Study the lantern. Not for sailing. Use when outside.",
  "Study the lantern. Use when outside. Use when traveling. Not for sailing. Not for walking.",
  "Study the lantern. Use when ",
  "Study the lantern. Use when  Not for the daytime.",
  "Study the lantern. Use when\u00a0sailing.\u00a0Not for\u00a0climbing.",
  "Study the lantern. Use when\ufeffsailing.\ufeffNot for\ufeffclimbing.",
  "Study the lantern. Use when\u0085sailing.\u0085Not for\u0085climbing.",
  "Study the lantern. Use when \u0085sailing.\u0085 Not for \u0085climbing.",
  "Study the lantern. Use when\t  \ufeffsailing.\ufeff  Not for  \ufeffclimbing.\ufeff",
  "Study the lantern. Use whenNot for the shelter.",
  "Study the lantern. Not for ",
  "Study the lantern. Use when",
  "Study the lantern under heavy fog. It has a light.",
  "Study the lantern with a crew.\tUse when outside a port. Not for boats."
];
for(let i=0;i<descriptions.length;i++)f.add("variant-"+i,'"'+descriptions[i]+'"',"Example "+i);
const requests=[];
const server=createServer(async(req,res)=>{
  let raw="";
  for await(const part of req)raw+=part;
  const payload=JSON.parse(raw);
  const name=Object.keys(payload.questions.pick_a.criteria)[0];
  requests.push({name,fields:payload.state.skills[name],criterion:payload.questions.pick_a.criteria[name],digest:hash(payload)});
  res.end(JSON.stringify(fixtureAnswer(payload,{skill:name})));
});
server.listen(0,"127.0.0.1");
await once(server,"listening");
const answers=[];
try{
  for(const kind of ["node","blood"]){
    const app=await f.instance(kind);
    const key=join(app.dir,"local.key");
    writeFileSync(key,"synthetic",{mode:0o600});
    writeFileSync(join(app.dir,"preload.json"),JSON.stringify({
      provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:"http://127.0.0.1:"+server.address().port,compact:true,progressive:true
    }),{mode:0o600});
    await app.start();
    const rows=[];
    try{
      for(const [i] of descriptions.entries()){
        const name="variant-"+i;
        for(const [q,message] of ["Study the lantern.","Support sailing in heavy weather."].entries()){
          const offset=requests.length;
          const params={message,session_id:"sample-"+i+"-"+q,run:"run",preload:"only",_meta:{[view]:{agent:"worker",only:[name]}}};
          const {code,json}=await app.request(rpc("theangryskills/hint",params));
          assert.equal(code,200);
          assert.equal(json.result.skill,name);
          assert.equal(requests.length,offset+1);
          rows.push(requests[offset]);
        }
      }
    }finally{await app.stop();}
    answers.push(rows);
  }
  assert.equal(answers[0][0].fields.use_when,"guiding climbers.");
  assert.equal(answers[0][1].fields.use_when,undefined);
  assert.equal(answers[0][7].fields.not_for,"sailing. Use when outside.");
  const fail=[];
  for(const [i,row] of answers[0].entries()){
    const actual=answers[1][i];
    if(row.digest!==actual.digest)fail.push({i,expected:row.fields,actual:actual.fields});
  }
  if(fail.length)console.log(JSON.stringify(fail));
  assert.equal(fail.length,0);
  console.log(answers[0].length,"matching provider payloads including repeated, incomplete and Unicode markers.");
}finally{server.closeAllConnections();server.close();}

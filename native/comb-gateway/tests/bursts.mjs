import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {readFileSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {base,createFixture,rpc,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";
const {post}=await import(pathToFileURL(join(base,"dist/tests/fixtures/gateway.js")));
using f=createFixture();
f.add("weather-notes","Audit a ship log. Use when checking weather notes.","Read the ship log.");
const body=" ".repeat(1048577);
const calls=[];
const provider=createServer(async(req,res)=>{
  let raw="";
  for await(const part of req)raw+=part;
  const input=JSON.parse(raw);
  calls.push(true);
  await delay(4);
  res.end(JSON.stringify(fixtureAnswer(input,{skill:"weather-notes"})));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
const binary=resolve(process.env.COMB_BINARY??"out/comb-gateway");
const old=process.env.COMB_ALTERNATE;
const digest=p=>createHash("sha256").update(readFileSync(p)).digest("hex");
const out={node:process.version,binary:digest(binary),previous:old?digest(old):null,runs:[]};
async function burst(kind,round,width){
  const app=await f.instance(kind==="previous"?"blood":kind,kind+"-"+round+"-"+width);
  const key=join(app.dir,"local.key");
  writeFileSync(key,"synthetic",{mode:0o600});
  writeFileSync(join(app.dir,"preload.json"),JSON.stringify({
    provider:"typesafe",key_file:key,model:"jev-1.0.0",base_url:url,compact:true,shortlist:true,progressive:true
  }),{mode:0o600});
  process.env.COMB_BINARY=kind==="previous"?old:binary;
  try{await app.start();}finally{process.env.COMB_BINARY=binary;}
  const stagger=process.argv.includes("--stagger");
  const result={kind,round,width,stagger,requests:0,ack:0,error:{},ping:[],delivered:0};
  const upload=async mode=>{
    result.requests++;
    try{
      const answer=mode==="post"?
        await post(app.port,null,{token:f.credentials.openclaw.token,raw:body}):
        await app.request(null,{raw:body});
      assert.equal(answer.code??answer.status,413);
      assert.equal(answer.json.reason,"body_too_large");
      result.ack++;
    }catch(error){
      const code=error?.cause?.code??error?.code;
      if(!["EPIPE","ECONNRESET","UND_ERR_SOCKET"].includes(code))throw error;
      result.error[code]=(result.error[code]??0)+1;
    }
  };
  const ping=async()=>{
    const when=process.hrtime.bigint();
    const res=await app.request(rpc("ping"),{host:"codex"});
    assert.equal(res.code,200);
    assert.deepEqual(res.json.result,{});
    result.ping.push(Number(process.hrtime.bigint()-when));
  };
  const prompt=async i=>{
    const params={message:"Audit a ship log.",session_id:"temporary-"+i,run:"run",preload:"only",_meta:{[view]:{agent:"worker"}}};
    const before=calls.length;
    const {code,json}=await app.request(rpc("theangryskills/hint",params));
    assert.equal(code,200);
    assert.equal(json.result.skill,"weather-notes");
    assert(json.result.text.includes("Read the ship log."));
    assert.equal(calls.length-before,1);
    result.delivered++;
  };
  try{
    await ping();
    for(let i=0;i<20;i++){
      await Promise.all([prompt(i),...Array.from({length:width},async(_,j)=>{if(stagger&&j%2)await delay(1);return upload((i+j)%2?"post":"fetch");}),ping()]);
    }
    await delay(12);
    await ping();
    out.runs.push(result);
    console.log(kind,width,round,result.ack+"/"+result.requests,"delivered",result.delivered);
  }finally{await app.stop();}
}
try{
  const rounds=Number(process.argv[2]??2);
  assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=12);
  for(const width of [2,8,16])for(let i=0;i<rounds;i++){
    const order=[old?"previous":"node","blood"];
    for(const kind of i%2?[...order].reverse():order)await burst(kind,i,width);
  }
  assert.equal(digest(binary),out.binary);
  if(old)assert.equal(digest(old),out.previous);
  if(process.env.COMB_EVIDENCE)writeFileSync(join(process.env.COMB_EVIDENCE,"bursts.json"),JSON.stringify(out,null,2)+"\n");
  if(out.runs.some(row=>row.kind==="blood"&&row.ack!==row.requests))process.exitCode=1;
}finally{
  provider.closeAllConnections();
  provider.close();
}

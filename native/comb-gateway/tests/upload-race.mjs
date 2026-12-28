import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {base,createFixture,rpc} from "./fixture.mjs";

const {post}=await import(pathToFileURL(join(base,"dist/tests/fixtures/gateway.js")));
using f=createFixture();
const apps=await Promise.all(["node","blood"].map(kind=>f.instance(kind)));
const payload=" ".repeat(1048577);
const digest=path=>createHash("sha256").update(readFileSync(path)).digest("hex");
const totals={};
const run=async (app,mode)=>{
  const key=app.kind+"-"+mode;
  let result;
  try {
    let code,body;
    if(mode==="fetch"){
      const response=await app.request(null,{raw:payload});
      code=response.code;
      body=response.json;
    }else{
      const data=mode==="chunked"?{chunks:[payload.slice(0,600*1024),payload.slice(600*1024)]}:{raw:payload};
      const response=await post(app.port,null,{token:f.credentials.openclaw.token,...data});
      code=response.status;
      body=response.json;
    }
    assert.equal(code,413);
    assert.equal(body?.reason,"body_too_large");
    result="rejected";
  }catch(error){
    const failure=error?.cause?.code??error?.code;
    if(!["EPIPE","ECONNRESET","UND_ERR_SOCKET"].includes(failure))throw error;
    result=failure;
  }
  totals[key]??={};
  totals[key][result]=(totals[key][result]??0)+1;
  assert.equal((await app.request(rpc("ping"))).code,200);
};
const rounds=80;
try {
  for(const a of apps)await a.start();
  for(const mode of ["fetch","declared","chunked"]){
    for(let i=0;i<rounds;i++)await Promise.all(apps.map(a=>run(a,mode)));
  }
}finally{await Promise.all(apps.map(a=>a.stop()));}
const report={rounds,node:process.version,binary:digest(resolve(process.env.COMB_BINARY??"out/comb-gateway")),
  client:digest(join(base,"dist/tests/fixtures/gateway.js")),totals};
if(process.env.COMB_EVIDENCE){
  mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
  writeFileSync(join(process.env.COMB_EVIDENCE,"upload-race.json"),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(totals,null,2));
if(!Object.values(totals).every(v=>v.rejected===rounds))process.exitCode=1;

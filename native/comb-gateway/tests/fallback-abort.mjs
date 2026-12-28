import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:http";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {writeFileSync} from "node:fs";
import {createFixture,populate,rpc,view} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";

using fixture=createFixture();
populate(fixture);
const key="test-only";
let error=false, selections=0, followups=0;
const held=new Set();
const provider=createServer(async (req,res)=>{
  assert.equal(req.headers.authorization,"Bearer "+key);
  let raw="";
  for await (const chunk of req)raw+=chunk;
  const body=JSON.parse(raw);
  if(body.questions.pick_a) {
    selections++;
    if(error){res.writeHead(503);res.end("{}");}
    else res.end(JSON.stringify(fixtureAnswer(body,{fit:0.22})));
    return;
  }
  followups++;
  held.add(res);
  res.on("close",()=>held.delete(res));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
const until=async (check,message)=>{
  const deadline=performance.now()+1400;
  while(!check()){
    assert(performance.now()<deadline,message+" (still active: "+held.size+")");
    await delay(4);
  }
};
const app=await fixture.instance("blood");
const path=join(app.dir,"provider.key");
writeFileSync(path,key,{mode:0o600});
const base={provider:"typesafe",key_file:path,model:"jev-1.0.0",base_url:url};
for(const name of ["hint","preload"]) {
  const config=name==="preload"?{...base,compact:true,reuse:true}:base;
  writeFileSync(join(app.dir,name+".json"),JSON.stringify(config),{mode:0o600});
}
const request=i=>rpc("theangryskills/hint",{
  message:"Review support logs for ticket "+i,session_id:"s-"+i,run:"run",context_id:"one",
  preload:"auto",_meta:{[view]:{agent:"worker"}}
});
try {
  await app.start();
  for(const mode of ["miss","error"]){
    error=mode==="error";
    const controller=new AbortController();
    const previous=selections;
    const pending=Array.from({length:4},(_,i)=>fetch(app.url(),{
      method:"POST",headers:{authorization:"Bearer "+fixture.credentials.openclaw.token,"content-type":"application/json"},
      body:JSON.stringify(request(mode+i)),signal:controller.signal
    }));
    const settled=Promise.allSettled(pending);
    try {
      await until(()=>selections===previous+4 && held.size>=4,"fallback did not start");
      const busy=await app.request(request("rejected-"+mode));
      assert.equal(busy.json.result.why??busy.json.result.reason,"hint_busy");
      controller.abort();
      for(const row of await settled)assert.equal(row.reason?.name,"AbortError");
      await until(()=>held.size===0,"non-reusable fallback kept running after cancellation");
      const next=request("fresh-"+mode);
      next.params.preload="only";
      const retry=await app.request(next);
      assert.equal(selections,previous+5);
      assert.equal(retry.json.result.why??retry.json.result.reason,"no_preload");
      console.log(mode,"all 4 slots occupied, then released. New request accepted.");
    } finally {controller.abort();await settled;}
  }
  assert(followups>=8);
} finally {
  for(const res of held)res.destroy();
  await app.stop();
  provider.closeAllConnections();
  provider.close();
}

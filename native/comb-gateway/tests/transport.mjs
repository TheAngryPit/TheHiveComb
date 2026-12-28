import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { createHash } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createFixture, populate, rpc, tool } from "./fixture.mjs";

using f = createFixture();
populate(f);
for (const kind of ["node","blood"]) {
  const app=await f.instance(kind);
  const cred=f.credentials.openclaw;
  const file=join(app.dir,"harnesses",createHash("sha256").update(cred.token).digest("hex")+".json");
  const original=readFileSync(file);
  const saved=file+".saved";
  const ping = rpc("ping");
  const start=(extra={})=>{
    const req=request(app.url(),{method:"POST",headers:{authorization:"Bearer "+cred.token,"content-type":"application/json",...extra},agent:false,signal:AbortSignal.timeout(6000)});
    const result=once(req,"response").then(async ([res])=>{
      let text="";
      for await (const chunk of res) text+=chunk;
      return {code:res.statusCode,body:JSON.parse(text)};
    });
    return {req,result};
  };
  await app.start();
  try {
    const {req,result}=start();
    req.write('{"jsonrpc":"2.0",');
    await delay(50);
    const independent=await Promise.all(Array.from({length:16},()=>app.request(ping,{host:"hermes"})));
    assert(independent.every(x=>x.code===200));
    await app.revoke("openclaw");
    req.end('"id":1,"method":"ping"}');
    assert.equal((await result).code,401);
    writeFileSync(file,original,{mode:0o600});
    assert.equal((await app.request(ping)).code,200);
    chmodSync(file,0o644);
    assert.equal((await app.request(ping)).code,500);
    chmodSync(file,0o600);
    renameSync(file,saved);
    symlinkSync(saved,file);
    assert.equal((await app.request(ping)).code,500);
    unlinkSync(file);
    renameSync(saved,file);
    const host=start({host:"elsewhere.example"});
    host.req.end(JSON.stringify(ping));
    assert.equal((await host.result).code,403);
    const chunks=start();
    chunks.req.write('{"jsonrpc":"2.0","method":"ping","id":"');
    chunks.req.write('a🐝');
    chunks.req.end('"}');
    assert.deepEqual((await chunks.result).body,{jsonrpc:"2.0",id:"a🐝",result:{}});
    const exact=start();
    const plain=JSON.stringify(ping);
    exact.req.end(plain.padEnd(1048576));
    assert.equal((await exact.result).code,200);
    const oversized=start();
    oversized.req.write(" ".repeat(1048576));
    oversized.req.end("!");
    const rejected=await oversized.result;
    assert.equal(rejected.code,413);
    assert.equal(rejected.body.reason,"body_too_large");
    assert.equal((await app.request(ping)).code,200);
    if(process.argv.includes("--with-load")) {
      const delayed=start();
      const load=JSON.stringify(tool("load",{name:"issue-triage"}));
      delayed.req.write(load.slice(0,10));
      await delay(60);
      await app.scope(["factura"]);
      delayed.req.end(load.slice(10));
      const response=await delayed.result;
      assert.equal(response.body.result.structuredContent.reason,"unknown_name");
      assert(!JSON.stringify(response).includes("First identify"));
      await app.scope(null);
      assert.equal((await app.request(tool("load",{name:"issue-triage"}))).json.result.structuredContent.status,"ok");
    }
    console.log(kind,"admission, concurrent requests, revocation during upload, permissions, symlink, host, Unicode, exact/overflow, recovery passed");
  } finally {await app.stop();}
}

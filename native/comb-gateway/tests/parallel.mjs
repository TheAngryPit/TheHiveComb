import assert from "node:assert/strict";
import {Agent,request} from "node:http";
import {createHash} from "node:crypto";
import {createFixture,modern,tool,view} from "./fixture.mjs";

using fixture=createFixture();
const clients=Object.keys(fixture.credentials).map((host,i)=>{
  const name="process-"+i;
  const {body}=fixture.add(name,"Check outgoing inventory.","Règle für Prozess "+i+".");
  const digest=data=>createHash("sha256").update(data).digest("hex");
  const hash=digest(Buffer.from(body).toString("latin1")).slice(0,32);
  const revision="sha256:"+digest("SKILL.md\0"+digest(body)+"\n");
  return {host,name,body,hash,revision,agent:"operator-"+i,session_id:"session-"+i,harness:fixture.credentials[host].id};
});
assert.equal(clients.length,4);
const count=100;
const event=(client,i)=>({agent:client.agent,host:client.host,harness:client.harness,
  skill_id:client.name,skill_revision:client.revision,session_id:client.session_id,run_id:"run-"+i,tool_call_id:"call-"+i,
  activation_source:"vault_load",delivered:1,revision_status:"complete"});
const use=({host,harness,agent,name,hash})=>({host,harness,agent,folder:name,hash,op:"load"});
const order=rows=>rows.map(row=>JSON.stringify(Object.entries(row).sort())).sort();
const expected=order(clients.flatMap(client=>Array.from({length:count},(_,i)=>event(client,i))));
const uses=order(clients.flatMap(client=>Array.from({length:count},()=>use(client))));
for (const kind of ["node","blood"]) {
  const app=await fixture.instance(kind);
  const pools=clients.map(()=>new Agent({keepAlive:true,maxSockets:1}));
  for(const client of clients)await app.scope([client.name],client.host);
  await app.start();
  try {
    const held=[];
    function send(c,index,i) {
      const row=event(c,i);
      const body=JSON.stringify(tool("load",{name:c.name},{_meta:{session_id:c.session_id,
        run:row.run_id,tool_call_id:row.tool_call_id,[view]:{agent:c.agent}}}));
      return new Promise((ok,fail)=>{
        const req=request(app.url(),{method:"POST",agent:pools[index],headers:{
          "content-type":"application/json","content-length":Buffer.byteLength(body),
          authorization:"Bearer "+fixture.credentials[c.host].token}},res=>{
            let out="";
            res.setEncoding("utf8");
            res.on("data",chunk=>out+=chunk);
            res.on("error",fail);
            res.on("end",()=>{
              try {
                assert.equal(res.statusCode,200);
                const result=JSON.parse(out).result.structuredContent;
                assert.equal(result.status,"ok");
                assert.equal(result.body,c.body);
                ok();
              } catch(e){fail(e);}
            });
          });
        req.setTimeout(15000,()=>req.destroy(new Error("load timeout")));
        req.on("error",fail);
        if(i!==0){req.end(body);return;}
        req.write(body.slice(0,-1),err=>{
          if(err){fail(err);return;}
          held.push(req);
          if(held.length===clients.length)for(const peer of held)peer.end("}");
        });
      });
    }
    await Promise.all(clients.map(async(c,index)=>{
      for(let i=0;i<count;i++)await send(c,index,i);
      await send(c,index,1);
      const denied=await app.request(tool("load",{name:clients[(index+1)%clients.length].name}),{host:c.host});
      assert.equal(denied.json.result.structuredContent.reason,"unknown_name");
    }));
    assert.equal(held.length,4);
    assert(Array.isArray((await app.request(modern("skills/list"))).json.result.skills));
  } finally {for(const pool of pools)pool.destroy();await app.stop();}
  app.db(db=>{
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    const rows=db.prepare("SELECT agent,host,harness,skill_id,skill_revision,session_id,run_id,tool_call_id,activation_source,delivered,revision_status FROM skill_activation").all();
    const recorded=db.prepare("SELECT host,harness,agent,folder,hash,op FROM skill_use").all();
    assert.equal(rows.length,expected.length);
    assert.equal(recorded.length,uses.length);
    assert.equal(db.prepare("SELECT COUNT(DISTINCT activation_id) n FROM skill_activation").get().n,expected.length);
    for(const [actual,reference] of [[order(rows),expected],[order(recorded),uses]]) {
      for(let i=0;i<reference.length;i++)assert.equal(actual[i],reference[i]);
    }
    console.log(kind,"4 concurrent harnesses, 400 distinct receipts and uses, 4 idempotent retries, 4 denied cross-reads");
  });
}

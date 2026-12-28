import assert from "node:assert/strict";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {pathToFileURL} from "node:url";
import {base,createFixture,rpc,modern} from "./fixture.mjs";
const {UsageStore}=await import(pathToFileURL(join(base,"dist/src/gateway/usage.js")));
using f=createFixture();
for(const name of ["four","one","three","two"])f.add(name,"Document "+name,"Perform step "+name+".");
const task=rpc("initialize",{protocolVersion:"2025-06-18"});
const list=modern("skills/list");
for(const kind of ["node","blood"]){
 const app=await f.instance(kind);
 (await UsageStore.openWritable(app.dir)).close();
 const insert=(host,folder,n)=>{
  const db=new DatabaseSync(join(app.dir,"usage.sqlite"));
  try{
   assert.equal(db.prepare("PRAGMA user_version").get().user_version,8);
   db.exec("BEGIN");
   const q=db.prepare("INSERT INTO skill_use(at,host,folder,hash,op,harness,agent) VALUES(?,?,?,?,?,?,?)");
   const time=Date.now()-40000;
   for(let i=0;i<n;i++)q.run(time+i,host,folder,"synthetic","read_resource",f.credentials[host].id,"operator");
   db.exec("COMMIT");
  } finally {db.close();}
 };
 insert("codex","three",5);
 insert("claude","two",12);
 await app.start();
 try{
  const check=async(host,first)=>{
   const response=await app.request(list,{host,headers:{connection:"close"}});
   assert.equal(response.json.result.skills[0].frontmatter.name,first,kind+"/"+host);
  };
  await check("codex","three");
  await check("claude","two");
  insert("codex","one",5100);
  await check("codex","three");
  await check("claude","two");
  const t=process.hrtime.bigint();
  const refresh=app.request(task,{host:"codex",headers:{connection:"close"}});
  const ping=app.request(rpc("ping"),{host:"hermes"}).then(response=>{
    assert.equal(response.code,200);
    return Number(process.hrtime.bigint()-t)/1e6;
  });
  assert.equal((await refresh).code,200);
  await Promise.all([check("codex","one"),check("claude","two")]);
  console.log(kind,"warm order stable, new session re-ranked, second host unchanged. Concurrent ping ms",await ping);
 } finally{await app.stop();}
}

import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync,writeFileSync,symlinkSync} from "node:fs";
import {join} from "node:path";
import {createFixture,rpc,tool,view} from "./fixture.mjs";
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const meta={_meta:{session_id:"limit",run:"test",context_id:"one",[view]:{agent:"operator"}}};
const kinds=process.argv.includes("--reference")?["node"]:["node","blood"];
async function pair(f,suite,verify){
 const receipts={};
 for(const k of kinds) {
  const app=await f.instance(k);
  const responses=[];
  await app.start();
  try {
   const invoke=async message=>{
    const row=await app.request(message);
    assert.equal(row.code,200);
    responses.push(hash(row));
    return row.json.result.structuredContent??row.json.result;
   };
   await verify(invoke);
  } finally {await app.stop();}
  const records=app.db(db=>db.prepare("SELECT skill_id,skill_revision,revision_status FROM skill_activation ORDER BY id").all());
  receipts[k]={responses,records};
  console.log(k,suite,responses.length,records.map(r=>r.revision_status).join(","));
 }
 if(receipts.blood)assert.deepEqual(receipts.blood,receipts.node);
 return receipts.node;
}
{
 using f=createFixture();
 const name=n=>"index-"+String(n).padStart(4,"0");
 for(let i=0;i<2048;i++)f.add(name(i),"Document "+i,"Work on revision "+i);
 await pair(f,"2048 folders",async call=>{
  const list=await call(rpc("theangryskills/library"));
  assert.equal(list.scan_complete,false);
  assert.equal(list.total_skills,2000);
  assert.equal(list.skills.at(-1).name,name(1999));
  const search=await call(tool("search",{query:"Document 2047"}));
  assert.equal(search.scan_complete,false);
  assert.equal(search.total_skills,2000);
  assert(!search.candidates.some(x=>x.name===name(2047)));
  const last=await call(tool("load",{name:name(1999)},meta));
  assert.equal(last.status,"ok");
  const beyond=await call(tool("load",{name:name(2000)},meta));
  assert.equal(beyond.status,"not_found");
 });
}
{
 using f=createFixture();
 const normal=f.add("intact","Normal input.","One resource.");
 const limited=f.add("limited","Large bundle.","Read only the requested file.");
 const oversized=f.add("oversized","Large attachment.","Opening a large attachment.");
 f.add("large-body","Read this.","?".repeat(1024*1024));
 mkdirSync(join(f.vault,"empty"));
 symlinkSync(join(f.vault,"missing"),join(f.vault,"broken"));
 writeFileSync(join(normal.dir,"reference.txt"),"Été");
 for(let i=0;i<201;i++)writeFileSync(join(limited.dir,"part-"+String(i).padStart(3,"0")),"Piece "+i);
 writeFileSync(join(oversized.dir,"document.txt"),Buffer.alloc(1024*1024+1,48));
 const observed=await pair(f,"incomplete catalog and resources",async call=>{
  const list=await call(rpc("theangryskills/library"));
  assert.equal(list.scan_complete,false);
  assert.equal(list.total_skills,3);
  assert.equal((await call(tool("load",{name:"large-body"},meta))).status,"not_found");
  assert.equal((await call(tool("load",{name:"intact"},meta))).resources_total,1);
  const a=await call(tool("load",{name:"limited"},meta));
  assert.equal(a.resources.length,30);
  assert.equal(a.resources_total,200);
  const b=await call(tool("describe",{name:"limited"}));
  assert.equal(b.candidate.resources.length,200);
  const c=await call(tool("load",{name:"oversized"},meta));
  assert.equal(c.resources_total,1);
  assert.notEqual((await call(tool("read_resource",{handle:c.resources[0].handle},meta))).status,"ok");
 });
 assert.deepEqual(observed.records.map(r=>r.revision_status),["complete","partial","partial"]);
}

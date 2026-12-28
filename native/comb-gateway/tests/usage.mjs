import assert from "node:assert/strict";
import { createFixture, populate, rpc, tool, view } from "./fixture.mjs";
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";

using f = createFixture();
populate(f);
const expected=[];
const kinds=process.argv.includes("--reference")?["node"]:["node","blood"];
const tables=["skill_use","skill_activation","hint_decision","run_finished","skill_change"];
const rows=app=>app.db(db=>Object.fromEntries(tables.map(table=>[table,db.prepare("SELECT * FROM "+table+" ORDER BY rowid").all().map(row=>{
  const {id,at,activation_id,loaded_at,...fields}=row;
  if(activation_id)assert.match(activation_id,/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  if(loaded_at!=null)fields.credited=true;
  return fields;
})])));
for (const kind of kinds) {
  const app=await f.instance(kind);
  const meta={session_id:"bench",run:"t1",tool_call_id:"ticket",context_id:"ctx1",[view]:{agent:"aa"}};
  const go=async msg=>{
    const {json,code}=await app.request(msg);
    assert.equal(code,200);
    assert(!json.error,JSON.stringify(json.error));
    return json.result;
  };
  const load=(info,name="issue-triage")=>go(tool("load",{name},{_meta:{...meta,...info}}));
  await app.start();
  try {
    await go(rpc("theangryskills/library"));
    const hint={...meta,skill:"issue-triage",action:"hint",trigger:"user",leads:["factura","background","absent"],signals:{none:12},model:"test",calls:1.75,ms:25.5,why:"test",rubric_version:"lab",_meta:{[view]:{agent:"aa"}}};
    await go(rpc("theangryskills/hint_record",hint));
    const first=await load({session_id:"wrong"});
    assert.equal(first.structuredContent.status,"ok");
    await delay(65);
    assert.equal(rows(app).hint_decision[0].loaded_folder,null,"wrong session received credit");
    await load({});
    await load({});
    await load({delegate_id:"other"});
    await load({delegate_id:"other"});
    await load({context_id:"ctx2"});
    await load({tool_call_id:"ticket-2"});
    await load({run:"t2",preload:true});
    await load({run:"t3",[view]:{agent:"aa",user_invocable:true}});
    await go(tool("describe",{name:"factura"}));
    await go(tool("read_resource",{handle:first.structuredContent.resources[0].handle}));
    await go(rpc("theangryskills/skill_read",{...meta,name:"factura"}));
    await load({run:"t5",context_id:"*invalid"});
    for(let i=0;i<2;i++)await go(rpc("theangryskills/run_finished",{...meta,_meta:{[view]:{agent:"aa"}}}));
    await go(rpc("theangryskills/skill_changed",{name:"factura",action:"updated",source:"clawhub",version:"0.1.1",agents:["aa","bb"]}));
    await load({run:"denied",[view]:{agent:"aa",only:[]}});
    await delay(120);
  } finally {await app.stop();}
  const report=rows(app);
  console.log(kind,"after stop",Object.fromEntries(Object.entries(report).map(([k,v])=>[k,v.length])));
  assert(report.skill_activation.every(x=>x.run_id!=="denied"));
  assert.equal(report.skill_activation.filter(x=>x.run_id==="t1" && x.activation_source==="vault_load" && x.session_id==="bench").length,4);
  assert.equal(report.run_finished.length,1);
  assert.equal(report.skill_change.length,1);
  if(process.env.COMB_EVIDENCE)writeFileSync(join(process.env.COMB_EVIDENCE,kind+"-usage.json"),JSON.stringify(report,null,2));
  if(!expected.length)expected.push(report);
  else assert.deepEqual(report,expected[0]);
  const before=rows(app);
  await app.start();
  try {
    assert.equal((await load({run:"restarted"})).structuredContent.status,"ok");
  } finally {await app.stop();}
  const after=rows(app);
  assert.equal(after.skill_use.length,before.skill_use.length+1);
  assert.equal(after.skill_activation.length,before.skill_activation.length+1);
}
if (!process.argv.includes("--reference")) for (const version of [0,1]) {
  const app=await f.instance("blood","older-"+version);
  const file=join(app.dir,"usage.sqlite");
  const db=new DatabaseSync(file);
  db.exec("PRAGMA user_version="+version+"; CREATE TABLE test(data); INSERT INTO test VALUES(1);");
  db.close();
  chmodSync(file,0o600);
  const initial=readFileSync(file);
  await app.start();
  try {
    const {json}=await app.request(tool("load",{name:"factura"}));
    assert.equal(json.result.structuredContent.status,"ok");
  } finally {await app.stop();}
  assert.deepEqual(readFileSync(file),initial);
  console.log("Unsupported database untouched, delivery still available");
}

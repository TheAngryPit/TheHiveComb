import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { request } from "node:http";
import { createFixture, populate, rpc, tool, modern, proto, view } from "./fixture.mjs";

using f = createFixture();
const issue = populate(f);
const kinds = process.argv.includes("--reference") ? ["node"] : ["node","blood"];
const apps = await Promise.all(kinds.map(kind=>f.instance(kind)));
const evidence = process.env.COMB_EVIDENCE;
const selected = new Set((process.env.CASE_GROUP??"").split(",").filter(Boolean));
const rows=[];
const counts=Object.create(null);
const failures=[];
let group = "protocol";
const enabled=()=>!selected.size||selected.has(group);
async function declared(app) {
  const req=request(app.url(),{method:"POST",agent:false,signal:AbortSignal.timeout(6000),
    headers:{authorization:"Bearer "+f.credentials.openclaw.token,"content-type":"application/json",
      "content-length":"1048577",connection:"keep-alive"}});
  try {
    const response=once(req,"response");
    req.flushHeaders();
    const [res]=await response;
    let input="";
    for await(const part of res)input+=part;
    assert(res.complete);
    assert.equal(res.headers.connection,"close");
    const json=JSON.parse(input);
    assert.equal(json.reason,"body_too_large");
    return {code:res.statusCode,json,headers:Object.fromEntries(["cache-control","x-content-type-options","content-type","allow"].map(h=>[h,res.headers[h]??null]))};
  } finally {req.destroy();}
}
async function pair(name, req, opts = {}, check) {
  if(!enabled()) return;
  const results=await Promise.all(apps.map(app=>typeof req==="function"?req(app):app.request(req,opts)));
  const [ref,candidate]=results;
  const row={group,name,ref};
  rows.push(row);
  if(check)check(ref);
  if(candidate) {
    try {assert.deepStrictEqual(candidate,ref);}
    catch {failures.push(group+"/"+name); row.candidate=candidate;}
  }
  counts[group]=(counts[group]??0)+1;
  return ref.json?.result;
}
try {
  for(const a of apps) await a.start();
  const ping = rpc("ping");
  const code=n=>r=>assert.equal(r.code,n);
  await pair("ping",ping,{},code(200));
  await pair("string-id",rpc("ping",{},"São Paulo 🐝"));
  await pair("no-id",{jsonrpc:"2.0",method:"ping"});
  await pair("wrong-method",ping,{method:"GET"},code(405));
  await pair("wrong-route",ping,{path:"/else"},code(404));
  await pair("query",ping,{path:"/mcp?test=true"},code(200));
  await pair("denied-origin",ping,{headers:{origin:"https://example.org"}},code(403));
  await pair("opaque-origin",ping,{headers:{origin:"null"}},code(403));
  await pair("local-origin",ping,{headers:{origin:"https://localhost:4810"}},code(200));
  await pair("wrong-token",ping,{headers:{authorization:"Bearer "+"0".repeat(64)}},code(401));
  await pair("absent-token",ping,{headers:{authorization:""}},code(401));
  await pair("content-type",ping,{headers:{"content-type":"text/plain"}},code(415));
  await pair("content-charset",ping,{headers:{"content-type":"Application/JSON; charset=utf-8"}},code(200));
  await pair("batch",[ping],{},code(400));
  await pair("malformed",null,{raw:"{"},code(400));
  await pair("too-large",declared,{},code(413));
  await pair("too-large-recovery",ping,{},code(200));
  for (const [k,p] of [["null",null],["scalar",13],["blank",{}],["bad-version",{...ping,jsonrpc:"1"}],["missing-method",{jsonrpc:"2.0",id:false}],["method-not-found",rpc("absent")],["unknown-tool",tool("xx")],["initialized",rpc("initialized")],["notification",rpc("notifications/initialized")],["notify-modern",modern("notifications/anything")],["modern-bad",modern("absent")],["modern-ping",modern("ping")],["invalid-protocol",rpc("ping",{_meta:{[proto]:11}})],["old-protocol",rpc("ping",{_meta:{[proto]:"2099"}})]]) await pair(k,p);
  await pair("header-mismatch",modern("ping"),{headers:{"mcp-protocol-version":"2025-03-26"}},code(400));
  for(const method of ["resources/list","resources/templates/list","tools/list"]) {
    await pair(method,rpc(method));
    await pair("modern-"+method,modern(method));
  }
  group="catalog";
  const library="theangryskills/library";
  for(const protocolVersion of ["2024-11-05","2025-03-26","2025-06-18","invalid"]) await pair("init-"+protocolVersion,rpc("initialize",{protocolVersion}));
  await pair("discover",modern("server/discover"));
  for (const host of ["hermes","codex","openclaw","claude"]) await pair(host,rpc(library),{host});
  await pair("modern-library",modern(library));
  await pair("categories",tool("catalog"));
  for (const category of ["other","unknown","development","  BUSINESS "]) await pair(category,tool("catalog",{category,offset:0,limit:1}));
  for (const k of ["load","describe"]) {
    for(const name of ["issue-triage","/issue-triage","$factura","factura","deploy","background","issues-triage","/issues-triage","",0]) await pair(k+"-"+name,tool(k,{name}));
    await pair("bad-handle-"+k,tool(k,{handle:"bad",name:"issue-triage"}));
  }
  group="search";
  for (const q of ["tickets","bugs","issue-triage","recibos","prüfen","deploy","background","zzzz","tickets and bugs", "", "🐝".repeat(128), "🐝".repeat(129)]) await pair("search-"+q.slice(0,20)+"-"+q.length,tool("search",{query:q,limit:2}));
group="manifest";
  await pair("list",modern("skills/list"));
  for (const uri of ["skill://factura/SKILL.md","skill://issue-triage/SKILL.md","skill://issue-triage/templates/rules.md","skill://issue-triage/templ%61tes/rules.md","skill://issue-triage/binary.dat","skill://issue-triage/../other", "skill://ghost/SKILL.md", "unknown"]) {
    await pair("skill-"+uri,modern("skills/get",{uri}));
    await pair("resource-"+uri,modern("resources/read",{uri}));
  }
  group="read";
  const loaded=(await pair("load",tool("load",{name:"issue-triage"})))?.structuredContent;
  if(enabled()) {
    assert.equal(loaded.status,"ok");
    for (const r of loaded.resources) await pair("read-"+r.path,tool("read_resource",{handle:r.handle}));
    await pair("read-missing",tool("read_resource"));
    await pair("bad-handle",tool("read_resource",{handle:false}));
    await pair("modern-load",modern("tools/call",{name:"load",arguments:{handle:loaded.handle}}));
  }
  group="view";
  for(const [name,v] of Object.entries({only:{only:["factura"]},except:{except:["factura"]},auto:{model_invocable:true},manual:{user_invocable:true},empty:{only:[]},invalid:"bogus",agent:{agent:"a",only:["issue-triage","deploy"]},both:{only:["issue-triage"],except:["issue-triage"]}})) {
    await pair(name,rpc(library,{_meta:{[view]:v}}));
  }
  if(enabled()) {
    await Promise.all(apps.map(a=>a.scope(["factura"])));
    await pair("scoped",rpc(library));
    await pair("narrow",rpc(library,{_meta:{[view]:{agent:"b",only:["deploy"]}}}));
    await pair("scope-denied",tool("load",{name:"issue-triage"}));
    await pair("other-host",tool("load",{name:"issue-triage"}),{host:"codex"});
    await Promise.all(apps.map(a=>a.scope(null)));
    await pair("scope-restored",rpc(library));
  }
  group="usage";
  for(const [method,params] of [["skill_read",{name:"issue-triage"}],["skill_read",{name:"unknown"}],["skill_changed",{}],["hint_record",{}],["hint_record",{action:"quiet"}],["run_finished",{}],["run_finished",{run:"sample"}]]) await pair(method+"-"+JSON.stringify(params),rpc("theangryskills/"+method,params));
  group="hints";
  for(const host of ["hermes","openclaw","codex","claude"]) {
    for(const [k,params] of Object.entries({missing:{},natural:{message:"Can you prioritize these bugs?"},named:{message:"/issue-triage args"},dollar:{message:"$issue-triage args"},hidden:{message:"$issue-triage",_meta:{[view]:{except:["issue-triage"]}}},absent:{message:"/unknown-thing"},manual:{message:"/deploy",_meta:{[view]:{user_invocable:true}}},scheduled:{message:"/issue-triage",trigger:"cron"},preload:{message:"Review tickets",preload:"only"}})) await pair(host+"-"+k,rpc("theangryskills/hint",params),{host});
  }
  group="revision";
  if(enabled()) {
    const load=(await pair("before",tool("load",{name:"issue-triage"}))).structuredContent;
    writeFileSync(join(issue.dir,"SKILL.md"),issue.body+"\nNew instructions 🐝\n");
    await pair("edit",tool("load",{name:"issue-triage"}));
    await pair("old-handle",tool("load",{handle:load.handle}));
    await pair("old-resource",tool("read_resource",{handle:load.resources[0].handle}));
    await Promise.all(apps.map(a=>a.revoke("openclaw")));
    await pair("revoked",rpc(library),{},code(401));
    await pair("still-alive",rpc("ping"),{host:"hermes"},code(200));
  }
} finally {
  if(evidence) {
    mkdirSync(evidence,{recursive:true});
    writeFileSync(join(evidence,"contract.json"),JSON.stringify({counts,failures,rows},null,2));
  }
  console.log({kinds,total:rows.length,counts,different:failures.length,failures:failures.slice(0,12)});
  await Promise.all(apps.map(a=>a.stop()));
}
assert(rows.length,"unknown test group");
if(failures.length) process.exitCode=1;

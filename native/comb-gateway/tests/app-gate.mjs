import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {join} from "node:path";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {createFixture,populate,rpc,tool,modern,view} from "./fixture.mjs";

using f=createFixture();
populate(f);
const node=await f.instance("node");
const replay=await f.instance("node","fresh");
const blood=await f.instance("blood");
const contract=join(f.home,"requests.json");
const cases=[];
const include=(data,extra={})=>cases.push({path:"/mcp",method:"POST",
  headers:{"content-type":"application/json",authorization:"Bearer "+f.credentials.openclaw.token},
  body:JSON.stringify(data),...extra});
const ping=rpc("ping");
cases.push({path:"/missing"},{path:"/mcp"});
include(ping,{headers:{}});
include(ping,{path:"/mcp?test=true"});
include(ping);
include(rpc("ping",{},"São Paulo 🐝"));
include(rpc("notifications/initialized"));
include(rpc("nonsense"));
include([ping]);
include({}, {body:"unparseable"});
include(rpc("initialize",{protocolVersion:"2025-11-25"}));
include(rpc("tools/list"));
include(modern("server/discover"));
include(modern("skills/list"));
include(rpc("theangryskills/library"));
include(tool("search",{query:"tickets"}));
include(tool("catalog",{}));
include(tool("describe",{name:"issue-triage"}));
include(tool("load",{name:"issue-triage"}));
include(tool("load",{name:"factura"}));
include(tool("load",{name:"unknown"}));
include(tool("load",{name:"issue-triage"},{_meta:{[view]:{except:["issue-triage"]}}}));
include(tool("read_resource",{handle:"v:unknown"}));
include(rpc("theangryskills/hint",{message:"Hello",preload:"only"}));
include(rpc("theangryskills/hint",{message:"/issue-triage",trigger:"user"}));
const call=(...args)=>{
 try {
   return JSON.parse(execFileSync(process.env.BLOOD_ANYTHING??"blood-anything",["app",...args,"--json"],{
     cwd:f.home,env:{PATH:process.env.PATH,HOME:f.home,TMPDIR:f.home,LANG:"en_US.UTF-8"},
     timeout:40000,maxBuffer:16000000,stdio:["ignore","pipe","pipe"]
   }));
 } catch (e) {
   const text=String(e.stdout||e.stderr||e.message).replaceAll(f.credentials.openclaw.token,"[test-token]").replaceAll(f.home,"[tmp]");
   console.log(text.slice(0,1100));
   throw Error("Blood app comparison failed at "+args[0]);
 }
};
const binary=process.env.COMB_BINARY??"out/comb-gateway";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const candidate=sha(readFileSync(binary));
try {
  await node.start();
  await blood.start();
  writeFileSync(contract,JSON.stringify({kind:"http",port:node.port,compare_headers:["content-type","cache-control","x-content-type-options","allow"],cases}),{mode:0o600});
  const project=join(f.home,"http-test");
  const recording=call("record",contract,project);
  const port=node.port;
  await node.stop();
  await replay.start({},port);
  assert.equal(replay.port,port);
  const gate=call("gate",project,"--port",String(blood.port));
  const result={candidate,cases:cases.length,recording,gate};
  assert.equal(sha(readFileSync(binary)),candidate);
  assert.equal(gate.status,"PASS");
  assert.equal(gate.matched,cases.length);
  assert.equal(gate.original_rechecked,true);
  console.log("app gate",gate.status,gate.matched,"/",gate.total);
  if(process.env.COMB_EVIDENCE){
    mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
    const text=JSON.stringify(result,null,2).replaceAll(f.home,"<fixture>");
    assert(!text.includes(f.credentials.openclaw.token));
    writeFileSync(join(process.env.COMB_EVIDENCE,"app-gate.json"),text+"\n");
  }
} finally {await Promise.all([node.stop(),replay.stop(),blood.stop()]);}

import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {base,createFixture,populate} from "./fixture.mjs";
import {fixtureAnswer} from "./answers.mjs";
import {runChild,hookScript} from "./hooks.mjs";

using f = createFixture();
const issue=populate(f);
f.add("long-procedure","Long check.","Follow every step.");
const models=[];
const key="synthetic-positive-adapters";
const provider=createServer(async(req,res)=>{
  let raw="";
  for await (const chunk of req)raw+=chunk;
  assert.equal(req.headers.authorization,"Bearer "+key);
  const payload=JSON.parse(raw);
  models.push(Object.keys(payload.questions));
  if(!payload.questions.pick_a?.criteria?.["issue-triage"]) {
    res.writeHead(503);
    res.end("{}");
    return;
  }
  res.end(JSON.stringify(fixtureAnswer(payload,{})));
});
provider.listen(0,"127.0.0.1");
await once(provider,"listening");
const url="http://127.0.0.1:"+provider.address().port;
const pluginPath=process.env.COMB_PLUGIN??join(base,"integrations/openclaw/index.js");
const pluginSource=readFileSync(pluginPath);
assert.deepEqual(pluginSource,readFileSync(join(base,"integrations/openclaw/index.js")));
const {default:plugin}=await import(pathToFileURL(pluginPath));
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const rust=resolve(process.env.COMB_HOOK??join(base,"rust/hook/target/release/comb-hook"));
const hookHash=sha(readFileSync(rust));
const prompt="Please review the support tickets";
const log={};
const file=(dir,name,contents)=>{
  const path=join(dir,name);
  writeFileSync(path,contents,{mode:0o600});
  return path;
};
async function run(kind) {
  const app=await f.instance(kind);
  const first=models.length;
  const keyFile=file(app.dir,"fake.key",key);
  file(app.dir,"preload.json",JSON.stringify({
    provider:"typesafe",key_file:keyFile,model:"jev-1.0.0",base_url:url,codex:true,compact:true,progressive:true
  }));
  const tokens=Object.fromEntries(Object.entries(f.credentials).map(([k,v])=>[k,file(app.dir,k+".token",v.token+"\n")]));
  const outputs={};
  await app.start({THEHIVECOMB_ROSETTA:"1",THEHIVECOMB_ROSETTA_SELECTIVE:"1",THEHIVECOMB_ROSETTA_FAST:"1"});
  try {
    for(const host of ["codex","codex-rust","claude"]) {
      const language=host==="codex-rust"?"codex":host;
      const script=file(app.dir,host+".mjs",hookScript(f,language,app.url(),tokens[language]));
      const request=async(extra={})=>{
        const isRust=host==="codex-rust";
        const input=JSON.stringify({prompt,session_id:"s-"+host,agent_id:"test",delegate_id:"one",context_id:"c",context_epoch:1,...extra});
        const text=await runChild(f,isRust?rust:process.execPath,
          isRust?[String(app.port),tokens.codex,"MISSING","/unavailable","/unavailable"]:[script],input);
        return text?JSON.parse(text).hookSpecificOutput.additionalContext:"";
      };
      const a=await request();
      const b=await request();
      const c=await request({delegate_id:"other"});
      const d=await request({context_epoch:2});
      for (const body of [a,c,d])assert(body.includes(issue.body),host+" missing procedure");
      assert(!b.includes(issue.body),host+" duplicated procedure");
      await app.scope(["factura"],language);
      const denied=await request({session_id:host+"-limited"});
      await app.scope(null,language);
      assert(!denied.includes(issue.body));
      outputs[host]=[a,b,c,d,denied].map(sha);
    }
const hermes=async positive=>JSON.parse(await runChild(f,process.env.COMB_PYTHON??"python3",
      ["-B",join(import.meta.dirname,"hermes-driver.py"),join(base,"integrations/hermes/__init__.py"),f.vault,app.url(),tokens.hermes],"",
      {EXPECT_NATIVE_BODY:positive?"1":"0"}));
    outputs.hermes=(await hermes(true)).outputs;
    await app.scope(["factura"],"hermes");
    outputs.hermesDenied=(await hermes(false)).outputs;
    assert.deepEqual(outputs.hermesDenied,[false,false,false]);
    const hooks={};
    const messages=[];
    const pluginConfig={gatewayUrl:app.url(),tokenFile:tokens.openclaw,hint:true,hintSource:"gateway",preload:true};
    plugin.register({pluginConfig,config:{},logger:{info:line=>messages.push(line)},registerTool(){},on:(name,fn)=>{hooks[name]=fn;}});
    const ctx={sessionId:"isolated-"+kind,agentId:"synthetic",runId:"open-1",trigger:"user"};
    const ask=async(msg,ctx)=> (await hooks.before_prompt_build({prompt:msg,currentUserMessage:msg,messages:[]},ctx))?.prependContext??"";
    const a=await ask(prompt,ctx);
    assert(a.includes(issue.body),"OpenClaw did not see the skill. "+messages.join(" "));
    const b=await ask(prompt,{...ctx,runId:"open-2"});
    assert(!b.includes(issue.body),"OpenClaw repeated the skill");
    await hooks.after_compaction({},ctx);
    const c=await ask(prompt,{...ctx,runId:"open-3"});
    assert(c.includes(issue.body));
    const direct=await ask("/issue-triage",{...ctx,runId:"direct"});
    assert(direct.includes(issue.body));
    await app.scope(["factura"]);
    const denied=await ask(prompt,{...ctx,sessionId:"limited-"+kind,runId:"limited"});
    assert(!denied.includes(issue.body));
    outputs.openclaw=[a,b,c,direct,denied].map(sha);
    outputs.requestShapes=models.slice(first);
  } finally {await app.stop();}
  outputs.delivered=app.db(db=>db.prepare("SELECT host,activation_source AS source,delivered,count(*) AS n FROM skill_activation GROUP BY 1,2,3 ORDER BY 1,2,3").all());
  return outputs;
}
try {
  for (const kind of process.argv.includes("--reference")?["node"]:["node","blood"]) {
    log[kind]=await run(kind);
    console.log(kind,"Hermes",log[kind].hermes,"provider requests",log[kind].requestShapes.length,JSON.stringify(log[kind].delivered));
  }
} finally {provider.closeAllConnections();provider.close();}
if(process.env.COMB_EVIDENCE) {
  mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
  writeFileSync(join(process.env.COMB_EVIDENCE,"hooks.json"),JSON.stringify({hookHash,plugin:sha(pluginSource),...log},null,2)+"\n");
}
if(log.blood)assert.deepEqual(log.blood,log.node);

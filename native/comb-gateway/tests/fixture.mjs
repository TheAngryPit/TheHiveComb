import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, writeFileSync, realpathSync, readFileSync, existsSync, cpSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
export const base = realpathSync(process.env.COMB_BASE ?? resolve(import.meta.dirname, "../../.."));
const mod = name => import(pathToFileURL(join(base, "dist/src", name + ".js")));
const { enrollHarness, revokeHarness } = await mod("gateway/registry");
const { writeScope } = await mod("gateway/scope");
export const version = "2026-07-28";
export const proto = "io.modelcontextprotocol/protocolVersion";
export const view = "theangryskills/view";
export const rpc = (method, params = {}, id = 1) => ({ jsonrpc: "2.0", id, method, params });
export const modern = (method, params = {}) => rpc(method, { ...params, _meta: { [proto]: version, ...params._meta }});
export const tool = (name, args, extra = {}) => rpc("tools/call", {name, arguments: args, ...extra});
export function snapshotBinary(source, destination) {
  const root = dirname(dirname(source));
  if (basename(source) === "comb-gateway" && basename(dirname(source)) === "bin" &&
      (existsSync(join(root, "manifest.json")) || existsSync(join(root, "lib", "libsqlite3.dylib")) ||
       (existsSync(join(root, "lib", "manifest")) && existsSync(join(root, "libexec", "comb-gateway")))) &&
      existsSync(join(root, "lib"))) {
    cpSync(root, destination, {recursive:true, errorOnExist:true, force:false});
    return join(destination, "bin", "comb-gateway");
  }
  copyFileSync(source, destination);
  return destination;
}
export function createFixture() {
  const temp = mkdtempDisposableSync(join(tmpdir(),"comb-native-"));
  const home=realpathSync(temp.path);
  const vault=join(home,"vault");
  mkdirSync(vault,{mode:0o700});
  function add(name, desc, text, fields="", folder=name) {
    const dir=join(vault,folder);
    mkdirSync(dir,{recursive:true});
    const body="---\nname: "+name+"\ndescription: "+desc+"\n"+fields+"---\n"+text+"\n";
    writeFileSync(join(dir,"SKILL.md"), body);
    return {body,dir};
  }
  const credentials = Object.fromEntries(["openclaw","codex","hermes","claude"].map(host=>[host,{id:host+"-"+randomBytes(8).toString("hex"),token:randomBytes(32).toString("hex")}]));
  async function instance(kind, rootName = kind) {
    const dir=join(home,rootName);
    mkdirSync(dir,{mode:0o700});
    writeFileSync(join(dir,".comb-native-test"),"synthetic\n",{mode:0o600});
    for (const [host, id] of Object.entries(credentials)) await enrollHarness(dir,{host,mode:"owner_vault",vaultRoot:vault},id);
    let server, port, log, exit, diagnostics;
    async function start(opts={},listen=0) {
      assert(!server);
      const native=kind==="blood";
      const file=native?resolve(process.env.COMB_BINARY ?? "out/comb-gateway"):process.execPath;
      const prefix=native?[]:[join(base,"dist/src/cli.js")];
      const env={PATH:native?"/nonexistent":process.env.PATH,HOME:home,TMPDIR:home,LANG:"en_US.UTF-8",...opts};
      const wrapper=process.env.COMB_ACCOUNT;
      server=spawn(wrapper||file,[...(wrapper?[file]:[]),...prefix,"v2","gateway","serve","--gateway-dir",dir,"--port",String(listen),"--json"],{cwd:home,env,stdio:["ignore","pipe","pipe"]});
      log="";
      diagnostics=false;
      server.stderr.on("data",b=>{
        const text=log+b;
        diagnostics ||= /runtime error:|AddressSanitizer|UndefinedBehaviorSanitizer|LeakSanitizer|ThreadSanitizer/.test(text);
        log=text.slice(-4096);
      });
      exit=once(server,"close");
      const lines=createInterface({input:server.stdout});
      const timeout=setTimeout(()=>server?.kill(),12000);
      try {
        const first=await lines[Symbol.asyncIterator]().next();
        assert(!first.done, "startup failed "+kind+" "+log);
        port=JSON.parse(first.value).port;
        assert(Number.isInteger(port)&&port>0&&port<65536);
      } finally {clearTimeout(timeout);}
    }
    function url() {return "http://127.0.0.1:"+port+"/mcp";}
    async function request(message,opts={}) {
      const {host="openclaw",path,headers={},method="POST",raw}=opts;
      const res=await fetch(path?new URL(path,url()):url(),{method,headers:{"content-type":"application/json",authorization:"Bearer "+credentials[host].token,...headers},body:method==="GET"?undefined:(raw??JSON.stringify(message)),redirect:"error",signal:AbortSignal.timeout(15000)});
      const t=await res.text();
      opts.inspectText?.(t);
      return {code:res.status,headers:Object.fromEntries(["cache-control","x-content-type-options","content-type","allow"].map(h=>[h,res.headers.get(h)])),json:t?JSON.parse(t):null};
    }
    async function stop() {
      if(!server)return;
      const prev=server;server=undefined;
      prev.kill("SIGTERM");
      const timer=setTimeout(()=>prev.kill("SIGKILL"),6000);
      try {const [code,sig]=await exit;assert.equal(code,0,kind+" exited "+sig+" "+log); assert(!diagnostics,kind+" runtime diagnostic "+log);}
      finally {clearTimeout(timer);}
    }
    function scope(folders, host="openclaw", categories=[]) {
      return writeScope(dir,credentials[host].id,folders===null?null:{folders:new Set(folders),categories:new Set(categories)});
    }
    function db(fn) {
      const handle=new DatabaseSync(join(dir,"usage.sqlite"),{readOnly:true});
      try {return fn(handle);} finally {handle.close();}
    }
    return {dir,kind,start,stop,url,request,scope,db,revoke:host=>revokeHarness(dir,credentials[host].id),get pid(){return server?.pid},get port(){return port}, get stderr(){return log}};
  }
  return {home,vault,add,credentials,instance,[Symbol.dispose](){temp.remove()}};
}
export function populate(f) {
 const a=f.add("issue-triage","Review support tickets and prioritize bugs.","First identify the customer. Read templates/rules.md before reporting.");
 mkdirSync(join(a.dir,"templates"));
 writeFileSync(join(a.dir,"templates/rules.md"),"Regra 1. Verificar a versão e o âmbito.\n");
 writeFileSync(join(a.dir,"binary.dat"),Buffer.from([1,0,254]));
 f.add("factura","Conferir faturas e recibos em alemão.","Betrag prüfen. Não enviar sem confirmação.");
 f.add("deploy","Publish an approved release.","Only after approval.","disable-model-invocation: true\n");
 f.add("background","Track pending queues.","Keep a short log.","user-invocable: false\n");
 return a;
}

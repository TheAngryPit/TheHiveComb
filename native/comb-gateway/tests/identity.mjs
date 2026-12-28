import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {join,relative,dirname,resolve} from "node:path";
import {readFileSync,realpathSync,lstatSync,readdirSync} from "node:fs";

const root=realpathSync(process.env.COMB_BASE);
const get=name=>join(root,name);
const sha=f=>createHash("sha256").update(readFileSync(f)).digest("hex");
function tree(base,names) {
  const files=[];
  function append(path) {
    const file=join(base,path);
    const st=lstatSync(file);
    if(st.isDirectory())for(const name of readdirSync(file).sort())append(join(path,name));
    else if(st.isFile())files.push([path,sha(file)]);
    else throw new Error("Unpinned input "+path);
  }
  names.forEach(append);
  return {count:files.length,sha256:createHash("sha256").update(JSON.stringify(files)).digest("hex")};
}
const loader=createRequire(get("dist/src/vault/mcp-skills.js"));
const yamlPackage=realpathSync(loader.resolve("yaml/package.json"));
const dependency=dirname(yamlPackage);
const serverPlugin=get("integrations/openclaw/index.js");
const plugin=realpathSync(process.env.COMB_PLUGIN??serverPlugin);
const hook=realpathSync(process.env.COMB_HOOK??get("dist/src/native/comb-hook-"+process.platform+"-"+process.arch));
if(sha(plugin)!==sha(serverPlugin))throw new Error("OpenClaw plugin differs");
if(relative(root,dependency)!==join("node_modules","yaml"))throw new Error("Unexpected YAML dependency");
const toolchain=JSON.parse(readFileSync(get("node_modules/typescript/package.json"),"utf8"));
const input=["package.json","package-lock.json","tsconfig.json","scripts/build-rust.mjs","src","integrations","tests",
  ...["engine","hook"].flatMap(name=>["Cargo.lock","Cargo.toml","src"].map(n=>join("rust",name,n)))];
const source=resolve(import.meta.dirname,"../src");
const inputs=readdirSync(source).filter(name=>name==="package.lock"||name.endsWith(".blood")||name.endsWith(".c")).sort();
console.log(JSON.stringify({
  os:process.platform,arch:process.arch,node:process.version,nodeExecutable:sha(process.execPath),
  typescript:toolchain.version,bloodGateway:sha(process.env.COMB_BINARY),nativeSource:tree(source,inputs),
  candidatePlugin:sha(resolve(import.meta.dirname,"../../../integrations/openclaw/index.js")),
  verification:tree(resolve(import.meta.dirname,".."),["build.sh","tests"]),
  referenceSource:tree(root,input),dist:tree(root,["dist"]),cli:sha(get("dist/src/cli.js")),
  wasm:sha(get("dist/src/native/comb_engine.wasm")),openClaw:sha(plugin),hook:sha(hook),
  yaml:tree(dependency,["package.json","dist"])
},null,2));

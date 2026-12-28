import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {appendFileSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {join,relative,isAbsolute} from "node:path";
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";

const reference=file=>import(pathToFileURL(join(process.env.COMB_BASE,"dist",file)));
const original=await reference("tests/fixtures/gateway.js");
const preload=await reference("src/gateway/preload.js");
export const {post,rpc,callTool}=original;

function inside(path){
  const file=realpathSync(path);
  const rel=relative(realpathSync(process.env.TMPDIR),file);
  assert(rel&&!rel.startsWith("..")&&!isAbsolute(rel));
  return file;
}
function key(dir,path) {
  assert.equal(readFileSync(inside(path),"utf8").trim(),"ts-test-key");
  const dest=join(inside(dir),"provider.key");
  writeFileSync(dest,"ts-test-key\n",{mode:0o600});
  return dest;
}
export function cli(argv) {
  const pos=argv.indexOf("--key-file"), at=argv.indexOf("--gateway-dir");
  if(pos<0||at<0)return original.cli(argv);
  return original.cli(argv.with(pos+1,key(argv[at+1],argv[pos+1])));
}
export async function writePreloadConfig(dir,config){
  return preload.writePreloadConfig(inside(dir),{...config,keyFile:key(dir,config.keyFile)});
}
export async function startDaemon(directory) {
  const dir=inside(directory);
  for(const name of ["hint","preload"]) {
    const file=join(dir,name+".json");
    let config;
    try{config=JSON.parse(readFileSync(file,"utf8"));}
    catch(e){if(e.code==="ENOENT")continue;throw e;}
    if(config.base_url)assert.match(config.base_url,/^http:\/\/127\.0\.0\.1:\d+(?:\/[^?#]*)?$/);
    if(config.key_file) {
      config.key_file=key(dir,config.key_file);
      writeFileSync(file,JSON.stringify(config)+"\n",{mode:0o600});
    }
  }
  writeFileSync(join(dir,".comb-native-test"),"synthetic\n",{mode:0o600,flag:"wx"});
  const child=spawn(process.env.COMB_BINARY,["v2","gateway","serve","--gateway-dir",dir,"--port","0","--json"],
    {stdio:["ignore","pipe","pipe"],env:{...process.env,PATH:"/nonexistent"}});
  const timer=setTimeout(()=>child.kill("SIGKILL"),15000);
  let log="";
  child.stderr.on("data",b=>{log=(log+b).slice(-2000);});
  try {
    const out=createInterface({input:child.stdout});
    const line=await out[Symbol.asyncIterator]().next();
    assert(!line.done,"Gateway did not start. "+log);
    const {port}=JSON.parse(line.value);
    assert(Number.isInteger(port)&&port>0&&port<65536);
    appendFileSync(process.env.START_LOG,port+"\n");
    return {child,port};
  } catch(e){child.kill("SIGKILL");throw e;}
  finally{clearTimeout(timer);}
}
export async function startGateway({gatewayDir,port,observe,decisionOrigin}) {
  assert(port===0&&!observe&&!decisionOrigin);
  const daemon=await startDaemon(gatewayDir);
  const exit=once(daemon.child,"exit");
  return {port:daemon.port,async close(){
    daemon.child.kill("SIGTERM");
    assert.equal((await exit)[0],0);
  }};
}

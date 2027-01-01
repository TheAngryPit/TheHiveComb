import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:net";
import {join,resolve} from "node:path";
import {createInterface} from "node:readline";
import {base,createFixture,rpc} from "./fixture.mjs";

using f=createFixture();
const instance=await f.instance("blood");
const dir=["--gateway-dir",instance.dir];
const common=[...dir,"--json"];
const programs=[[process.execPath,join(base,"dist/src/cli.js")],[resolve(process.env.COMB_BINARY??"out/comb-gateway")]];
const config={cwd:f.home,env:{PATH:"/nonexistent",HOME:f.home,TMPDIR:f.home,LANG:"en_US.UTF-8"}};
const busy=createServer(s=>s.destroy());
busy.listen(0,"127.0.0.1");
await once(busy,"listening");
const port=String(busy.address().port);
const cases=[
  ["--json"],[...dir,"--port","0"],[...common,"--port"],[...dir,"--port","--json"],
  [...common,"--bogus"],[...common,"--json"],[...common,...dir],
  [...common,"--port","0","--port","0"],[...common,"--apply"],
  ...["1.5","70000","-1","no","NaN","Infinity",port,port+"e0","0x"+Number(port).toString(16)].map(value=>[...common,"--port",value])
];
const schema_version="theangryskills.gateway.v1";
try {
  for(const [index,args] of cases.entries()) {
    const outputs=programs.map(([cmd,...prefix])=>{
      const r=spawnSync(cmd,[...prefix,"v2","gateway","serve",...args],{...config,timeout:4000,encoding:"utf8"});
      if(r.status===null){
        const runtime=prefix.length?"reference":"candidate";
        assert.fail("launcher case "+index+" ("+runtime+"): "+(r.error?.code??r.signal??"no exit status"));
      }
      return [r.status,r.stdout,r.stderr];
    });
    assert.equal(outputs[0][0],1,"invalid baseline "+index);
    assert.deepEqual(outputs[1],outputs[0],"launcher case "+index);
  }
  console.log(cases.length,"invalid or occupied invocations matched");
} finally {busy.close();}
for(const [cmd,...prefix] of programs) {
  const child=spawn(cmd,[...prefix,"v2","gateway","serve",...common,"--port","0",...(prefix.length?["--engine","node"]:[])],config);
  const exit=once(child,"exit");
  const timer=setTimeout(()=>child.kill("SIGKILL"),8000);
  child.stdin.end();
  let output="";
  child.stdout.on("data",b=>{output+=b;});
  let expected;
  try {
    const lines=createInterface({input:child.stdout});
    const line=await lines[Symbol.asyncIterator]().next();
    const {port}=JSON.parse(line.value);
    const url="http://127.0.0.1:"+port+"/mcp";
    expected=JSON.stringify({schema_version,status:"listening",reason:"gateway_started",...(prefix.length?{engine:"node"}:{}),url,port})+"\n";
    assert.equal(output,expected);
    const ping=await fetch(url,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+f.credentials.openclaw.token},
      body:JSON.stringify(rpc("ping")),redirect:"error",signal:AbortSignal.timeout(2500)});
    assert.equal(ping.status,200);
    assert.deepEqual((await ping.json()).result,{});
  } finally {
    child.kill("SIGTERM");
    const result=await exit;
    clearTimeout(timer);
    assert.equal(result[0],0);
  }
  assert.equal(output,expected);
}
console.log("Verified engine-specific listening envelopes, live URLs, EOF and graceful stop");

import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {request,Agent} from "node:http";
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {createFixture,populate,rpc,tool,view} from "./fixture.mjs";

assert(!process.env.COMB_ACCOUNT,"sample gateway directly, without wrapper");
const sha=x=>createHash("sha256").update(x).digest("hex");
const binary=process.env.COMB_BINARY??"out/comb-gateway";
const fingerprint=sha(readFileSync(binary));
const rounds=Number(process.argv[2]??11), window=Number(process.argv[3]??1000);
assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=20);
assert(Number.isInteger(window)&&window>=20&&window%20===0&&window<=1500);
const p=(list,q)=>[...list].sort((a,b)=>a-b)[Math.ceil(list.length*q)-1];
using f=createFixture();
const issue=populate(f);
for(let n=0;n<223;n++)f.add("other-"+n,"Unrelated reference.","No action.");
const samples=[];
function stats(pid){
  assert(Number.isInteger(pid)&&pid>0);
  if(process.platform==="linux")return {
    rss:+readFileSync("/proc/"+pid+"/status","utf8").match(/VmRSS:\s*(\d+)/)[1],
    fd:readdirSync("/proc/"+pid+"/fd").length
  };
  const id=String(pid);
  const rss=+execFileSync("ps",["-p",id,"-o","rss="],{encoding:"utf8"}).trim();
  const fd=execFileSync("lsof",["-nP","-a","-p",id,"-Ff"],{encoding:"utf8"}).split("\n").filter(x=>/^f\d+$/.test(x)).length;
  assert(rss>0&&fd>0);
  return {rss,fd};
}
async function run(kind,mode){
  const app=await f.instance(kind,kind+"-"+mode);
  await app.scope(["issue-triage"]);
  await app.scope(["factura"],"codex");
  const pool=new Agent({keepAlive:true,maxSockets:1});
  const sockets=new WeakSet();
  let connected=0,loads=0,answered=0;
  function post(body,fresh=false,host="openclaw") {
    return new Promise((ok,fail)=>{
      const req=request(app.url(),{method:"POST",agent:fresh?false:pool,
        headers:{"content-type":"application/json",authorization:"Bearer "+f.credentials[host].token}},res=>{
        let buf="";
        res.on("data",b=>buf+=b);
        res.on("error",fail);
        res.on("end",()=>{
          try {
            assert.equal(res.statusCode,200);
            const json=JSON.parse(buf);
            assert(json.result,buf.slice(0,120));
            answered++;
            ok(json.result);
          } catch(e){fail(e);}
        });
      });
      req.on("socket",socket=>{if(!sockets.has(socket)){connected++;sockets.add(socket);}});
      req.on("error",fail);
      req.setTimeout(8000,()=>req.destroy(new Error("request timed out")));
      req.end(JSON.stringify(body));
    });
  }
await app.start();
  try{
    for(let i=0;i<rounds;i++){
      const load=[],ping=[];
      for(let j=0;j<window;j++){
        const id=String(i*window+j);
        const session_id=mode==="fixed"?"shared":"unique-"+id;
        const _meta={session_id,context_id:"c",run:"t",tool_call_id:id,[view]:{agent:"worker"}};
        const t=process.hrtime.bigint();
        const result=await post(tool("load",{name:"issue-triage"},{_meta}),j%20===19);
        load.push(Number(process.hrtime.bigint()-t)/1000);
        assert.equal(result.structuredContent.body,issue.body);
        loads++;
        if(j%20===19){
          const begin=process.hrtime.bigint();
          const response=await post(rpc("ping"));
          ping.push(Number(process.hrtime.bigint()-begin)/1000);
          assert.deepEqual(response,{});
          const denied=await post(tool("load",{name:"issue-triage"},{_meta}),false,"codex");
          assert.equal(denied.structuredContent.reason,"unknown_name");
          assert(!JSON.stringify(denied).includes("First identify"));
          const s=await post(tool("search",{query:"faturas"},{_meta}),false,"codex");
          assert.equal(s.structuredContent.total_skills,1);
          assert.equal(s.structuredContent.candidates[0]?.name,"factura");
        }
      }
      await delay(50);
      const sample={kind,mode,i,loads,connections:connected,answered,...stats(app.pid),
        load50:p(load,.5),load95:p(load,.95),ping50:p(ping,.5),ping95:p(ping,.95)};
      assert.equal(connected,1+loads/20,"unexpected connection count");
      assert.equal(answered,loads*23/20);
      samples.push(sample);
      console.log(JSON.stringify(sample));
    }
  } finally {pool.destroy();await app.stop();}
  app.db(db=>{
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
    for(const table of ["skill_activation","skill_use"]) {
      assert.equal(db.prepare("SELECT count(*) n FROM "+table).get().n,loads);
    }
    const row=db.prepare("SELECT count(*) n, count(DISTINCT session_id) sessions FROM skill_activation WHERE delivered=1 AND host='openclaw' AND skill_id='issue-triage'").get();
    assert.equal(row.n,loads);
    assert.equal(row.sessions,mode==="fixed"?1:loads);
  });
}
const kinds=process.argv.includes("--blood")?["blood"]:["node","blood"];
for(const kind of kinds)for(const mode of ["fixed","rotating"])await run(kind,mode);
assert.equal(sha(readFileSync(binary)),fingerprint);
if(process.env.COMB_EVIDENCE){
  mkdirSync(process.env.COMB_EVIDENCE,{recursive:true});
  writeFileSync(join(process.env.COMB_EVIDENCE,"soak.json"),JSON.stringify({fingerprint,rounds,window,samples},null,2)+"\n");
}

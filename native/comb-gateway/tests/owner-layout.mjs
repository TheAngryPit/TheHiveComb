import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, chmodSync} from 'node:fs';
import {createServer} from 'node:http';
import {userInfo} from 'node:os';
import {resolve, join} from 'node:path';
import {createInterface} from 'node:readline';
import {enrollHarness, revokeHarness} from '../../../dist/src/gateway/registry.js';
import {fixtureAnswer} from './answers.mjs';

const home=mkdtempSync(join(process.env.COMB_LAYOUT_PARENT || userInfo().homedir,'.comb-layout-'));
const profile=join(home,'.theangryskills'), gateway=join(profile,'gateway');
const credentials=[], menus=[];
const provider=createServer(async(req,res)=>{
  let raw='';
  for await (const b of req) raw+=b;
  credentials.push(req.headers.authorization);
  res.writeHead(200,{'content-type':'application/json'});
  const body=JSON.parse(raw);
  menus.push(Object.keys(body.questions.pick_a?.criteria ?? {}));
  const skill=Object.keys(body.questions.pick_a?.criteria ?? {})[0];
  res.end(JSON.stringify(fixtureAnswer(body,{skill})));
});
let child;
try {
  provider.listen(0,'127.0.0.1');
  await once(provider,'listening');
  mkdirSync(profile,{mode:0o700});
  const base=resolve('../..');
  for(const name of ['dist/src','node_modules/yaml','package.json']) cpSync(join(base,name),join(home,name),{recursive:true});
  cpSync(resolve(process.env.COMB_BINARY || 'out/comb-gateway'),join(home,'bin/comb-gateway'));
  const key=join(profile,'provider.key');
  writeFileSync(key,'synthetic',{mode:0o600});
  async function enroll(host,name) {
    const vault=join(home,'.agents',host,'skills');
    const skill=join(vault,name);
    mkdirSync(skill,{recursive:true,mode:0o700});
    writeFileSync(join(skill,'SKILL.md'),'---\nname: '+name+'\ndescription: Prioritize support tickets.\n---\nProcedure '+name+' marker.');
    return enrollHarness(gateway,{host,mode:'owner_vault',vaultRoot:vault});
  }
  const a=await enroll('openclaw','issue-triage'), b=await enroll('codex','finance');
  const manual=join(home,'.agents','pi','skills','manual-only');
  mkdirSync(manual,{recursive:true,mode:0o700});
  writeFileSync(join(manual,'SKILL.md'),'---\nname: manual-only\ndescription: Prioritize support tickets by hand.\ndisable-model-invocation: true\n---\nManual instructions.');
  const piClients=await Promise.all(['pi','pi-roam'].map(host=>enroll(host,'support-'+host)));
  writeFileSync(join(gateway,'preload.json'),JSON.stringify({provider:'typesafe',key_file:key,model:'jev-1.0.0',base_url:'http://127.0.0.1:'+provider.address().port}),{mode:0o600});
  const doctor=()=>JSON.parse(execFileSync(process.execPath,[join(home,'dist/src/cli.js'),'v2','gateway','doctor','--gateway-dir',gateway,'--json']));
  assert.equal(doctor().next_engine,'blood');
  child=spawn(process.execPath,[join(home,'dist/src/cli.js'),'v2','gateway','serve','--gateway-dir',gateway,'--port','0','--json'],{env:{HOME:home,PATH:'/nonexistent'},stdio:['ignore','pipe','inherit']});
  const lines=createInterface({input:child.stdout});
  const deadline=setTimeout(()=>child.kill(),20000);
  deadline.unref();
  const first=await lines[Symbol.asyncIterator]().next();
  assert(!first.done);
  const started=JSON.parse(first.value);
  assert.equal(started.status,'listening',JSON.stringify(started));
  assert.equal(started.engine,'blood',JSON.stringify(started));
  async function rpc(client,method,params){
    const res=await fetch(started.url,{method:'POST',headers:{Authorization:'Bearer '+client.token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    return {status:res.status,text:await res.text()};
  }
  const load=(client,name)=>rpc(client,'tools/call',{name:'load',arguments:{name}});
  assert.match((await load(a,'issue-triage')).text,/Procedure issue-triage marker/);
  assert.doesNotMatch((await load(b,'issue-triage')).text,/Procedure issue-triage marker/);
  const hint=i=>rpc(a,'theangryskills/hint',{message:'Please prioritize these support tickets. '+i,preload:'only',session_id:'s'+i,context_id:'ctx'+i,run:'r'+i});
  assert.match((await hint(1)).text,/Procedure issue-triage marker/);
  assert.equal(credentials.at(-1),'Bearer synthetic');
  for (const [i,client] of piClients.entries()) {
    const params={message:'Please prioritize these support tickets.',_meta:{'theangryskills/view':{model_invocable:true}},preload:'only',session_id:'pi'+i,context_id:'ctx'+i,run:'pi'+i};
    const reply=await rpc(client,'theangryskills/hint',params);
    assert.ok(reply.text.includes('Procedure support-'+client.entry.host+' marker.'),reply.text);
  }
  const {beforeAgentStart}=await import('../../../integrations/pi/preload.mjs');
  const piDir=join(home,'pi-agent');
  mkdirSync(piDir,{mode:0o700});
  writeFileSync(join(piDir,'mcp.json'),JSON.stringify({mcpServers:{thehivecomb:{
    url:started.url,headers:{Authorization:'Bearer '+piClients[0].token}
  }}}),{mode:0o600});
  process.env.PI_CODING_AGENT_DIR=piDir;
  const event={messageType:'user',prompt:'Please prioritize customer support tickets.'};
  const ctx={sessionManager:{getSessionId:()=>'pi-proof',getLeafId:()=>null}};
  const delivery=await beforeAgentStart(event,ctx);
  assert.match(delivery.message.content,/Procedure support-pi marker/);
  assert.ok(menus.some(menu=>menu.includes('support-pi')));
  assert.ok(!menus.some(menu=>menu.includes('manual-only')));
  await revokeHarness(gateway,piClients[0].entry.id);
  assert.equal(await beforeAgentStart(event,ctx),undefined);
  writeFileSync(key,'rotated');
  await hint(2);
  assert.equal(credentials.at(-1),'Bearer rotated');
  const count=credentials.length;
  chmodSync(key,0o644);
  assert.equal(doctor().engine_fallback,'blood_provider_incompatible');
  await hint(3);
  assert.equal(credentials.length,count);
  await revokeHarness(gateway,a.entry.id);
  assert.equal((await load(a,'issue-triage')).status,401);
  assert.match((await load(b,'finance')).text,/Procedure finance marker/);
  console.log('PASS automatic Blood, separate vaults, Pi adapter, preload, rotation, privacy, independent revocation');
} finally {
  if(child?.pid && child.exitCode===null && child.signalCode===null){const closed=once(child,'close');child.kill();await closed}
  provider.close();
  rmSync(home,{recursive:true,force:true});
}

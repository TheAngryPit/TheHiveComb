import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {writeFileSync,existsSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {fixtureAnswer} from './answers.mjs';
import {createFixture,populate,rpc,view} from './fixture.mjs';

const legacy=process.argv.includes('--legacy');
const secret='synthetic-key-for-loopback-only';
using f=createFixture();
const issue=populate(f);
let hold,started,release,chosen="issue-triage";
const provider=createServer(async(req,res)=>{
  let raw='';
  for await(const chunk of req)raw+=chunk;
  const body=JSON.parse(raw);
  if(hold){hold=false;started();await new Promise(resolve=>{release=resolve});}
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify(fixtureAnswer(body,{skill:chosen})));
});
provider.listen(0,'127.0.0.1');
await once(provider,'listening');
const url='http://127.0.0.1:'+provider.address().port;
const app=await f.instance('blood');
const key=join(app.dir,'provider.key');
writeFileSync(key,secret+'\n',{mode:0o600});
writeFileSync(join(app.dir,'preload.json'),JSON.stringify({provider:'typesafe',key_file:key,model:'jev-1.0.0',base_url:url,codex:true,compact:true,reuse:true}),{mode:0o600});
const currentView={agent:'agent_a',model_invocable:true};
const base={message:'Please prioritize these support tickets.',preload:'only',selection_only:true,session_id:'s1',run:'r1',context_id:'one',delegate_id:'worker',_meta:{[view]:currentView}};
const call=(params)=>app.request(rpc('theangryskills/hint',params));
const ack=(receipt,extra={})=>app.request(rpc('theangryskills/run_finished',{session_id:'s1',run:'r1',context_id:'one',delegate_id:'worker',inline_receipt:receipt,_meta:{[view]:currentView},...extra}));
async function activations(){
  for(let i=0;i<25;i++){
    if(!existsSync(join(app.dir,'usage.sqlite')))return [];
    try{return app.db(db=>db.prepare("SELECT skill_id,activation_source,delivered FROM skill_activation ORDER BY rowid").all());}catch{await delay(40)}
  }
  throw Error('usage database was not initialized');
}
try {
  await app.start();
  const result=(await call({...base,inline_preload:'comb-v1'})).json.result;
  assert.equal(result.status,'ok');
  assert.equal(result.action,'hint');
  assert.equal(result.selection_only,true);
  assert.equal(result.skill,'issue-triage');
  if(legacy){
    assert.equal(result.inline_preload,undefined);
    assert.equal(result.inline,undefined);
    assert.equal(result.text,null);
  } else {
    assert.equal(result.inline_preload,'comb-v1');
    assert.equal(result.inline.name,'issue-triage');
    assert.equal(result.inline.handle,result.handle);
    assert.equal(result.inline.body,issue.body);
    assert.equal(result.inline.resources_total,2);
    assert.match(result.inline.receipt,/^[0-9a-f]{32}$/);
    assert.deepEqual(await activations(),[]);
    await ack(result.inline.receipt,{delegate_id:'other'});
    await ack(result.inline.receipt,{context_id:'other'});
    await ack(result.inline.receipt,{_meta:{[view]:{agent:'another',model_invocable:true}}});
    assert.deepEqual(await activations(),[]);
    await ack(result.inline.receipt);
    await ack(result.inline.receipt);
    const rows=await activations();
    assert.equal(rows.length,1);
    assert.equal(rows[0].skill_id,'issue-triage');
    assert.equal(rows[0].activation_source,'preload');
    assert.equal(rows[0].delivered,1);
    const old=await call({...base,session_id:'s2',run:'r2'});
    assert.equal(old.json.result.selection_only,true);
    assert.equal(old.json.result.inline,undefined);
    const long=f.add('long-reference','Accounting playbook','β'.repeat(8005));
    assert(long.body.length>8000);
    // Force a new snapshot; a long body must never create an inline activation.
    await delay(1100);
    chosen='long-reference';
    const reference=(await call({...base,message:'Accounting playbook',session_id:'long',run:'long',inline_preload:'comb-v1'})).json.result;
    assert.equal(reference.why,'preload_reference');
    assert.equal(reference.inline,undefined);
    assert.match(reference.handle,/^v:[a-f0-9]{24}$/);
    assert.equal((await activations()).length,1);
    chosen='issue-triage';
  }
  hold=true;
  const signalled=new Promise(resolve=>{started=resolve});
  const pending=call({...base,message:'Urgently sort the customers support tickets.',session_id:'s3',run:'r3',inline_preload:'comb-v1'});
  await Promise.race([signalled,delay(6000).then(()=>{throw Error('provider was not called')})]);
  await app.scope([]);
  release();
  const denied=await pending;
  assert.equal(denied.code,401);
  assert.equal(denied.json?.result?.inline,undefined);
  await app.scope(null);
  hold=true;
  const waiting=new Promise(resolve=>{started=resolve});
  const pendingRevoked=call({...base,message:'Review the urgent queue and reply.',session_id:'s4',run:'r4',inline_preload:'comb-v1'});
  await Promise.race([waiting,delay(6000).then(()=>{throw Error('provider was not called for revoke')})]);
  await app.revoke('openclaw');
  release();
  const revoked=await pendingRevoked;
  assert.equal(revoked.code,401);
  assert.equal(revoked.json?.result?.inline,undefined);
  console.log((legacy?'legacy':'inline')+' synthetic provider, attachments, scope change and receipt controls passed');
}finally{release?.();await app.stop();provider.closeAllConnections();provider.close()}

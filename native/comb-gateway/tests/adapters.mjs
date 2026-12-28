import {hookScript,runChild} from './hooks.mjs';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { base, createFixture, snapshotBinary, populate, rpc, tool, view } from './fixture.mjs';

const nativeSource = resolve(process.env.COMB_BINARY ?? 'out/comb-gateway');
const bytesHash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const hintTests = process.env.COMB_TEST_HINT === '1';
const preloadTests = process.env.COMB_TEST_PRELOAD === '1';
const python = process.env.COMB_PYTHON ?? 'python3';
const counts = {mcp:0, adapterProbes:0, jsHookProcesses:0, hermesProcesses:0};
const differences=[];
using f=createFixture();
const issue=populate(f);
const long=f.add('long-procedure','Follow the complete incident response procedure.',Array.from({length:260},(_,i)=>`Step ${i+1}: verify the observation before making any change.`).join('\n'));
mkdirSync(join(long.dir,'templates'));
const attachment=Array.from({length:140},(_,i)=>`Attachment line ${i+1}: inspect the approved scope.`).join('\n')+'\n';
writeFileSync(join(long.dir,'templates','plan.md'),attachment);
const before=bytesHash(nativeSource);const pinned=snapshotBinary(nativeSource,join(f.home,'candidate-gateway'));assert.equal(bytesHash(nativeSource),before,'candidate changed during snapshot');assert.equal(bytesHash(pinned),before);
const priorBinary=process.env.COMB_BINARY;process.env.COMB_BINARY=pinned;
const apps=[await f.instance('node','reference'),await f.instance('blood','candidate')];

async function pair(label,request,options={},validate=()=>{}) {
  const r=await Promise.all(apps.map(app=>app.request(request,options)));
  counts.mcp++;validate(r[0]);
  try {assert.deepStrictEqual(r[1],r[0])} catch {differences.push(label)}
  return r[0];
}
function structured(response){return response.json?.result?.structuredContent}
function assertNoLeak(response){assert(!JSON.stringify(response).includes('First identify the customer'));assert(!JSON.stringify(response).includes('Regra 1. Verificar'))}
async function tap(app) {
  const seen=[];
  const server=createServer(async(req,res)=>{
    try {
      assert.equal(req.method,'POST');assert.equal(req.url,'/mcp');
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);
      seen.push(JSON.parse(body.toString('utf8')));
      const reply=await fetch(app.url(),{method:'POST',headers:{'content-type':req.headers['content-type']||'application/json',authorization:req.headers.authorization||''},body,redirect:'error',signal:AbortSignal.timeout(10000)});
      res.writeHead(reply.status,{'content-type':reply.headers.get('content-type')||'application/json'});res.end(Buffer.from(await reply.arrayBuffer()));
    } catch {res.writeHead(500);res.end('{}')}
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)});
  return {seen,url:`http://127.0.0.1:${server.address().port}/mcp`,close:()=>new Promise(ok=>server.close(ok))};
}
async function hookProbe(app,host) {
 const capture=await tap(app);
 const token=join(f.home,`${app.kind}-${host}.token`);writeFileSync(token,f.credentials[host].token+'\n',{mode:0o600});
 const script=join(f.home,`${app.kind}-${host}.mjs`);writeFileSync(script,hookScript(f,host,capture.url,token));
 const stdin=(prompt,overrides={})=>JSON.stringify({prompt,session_id:'synthetic-session',agent_id:'synthetic-agent',context_id:'synthetic-context',context_epoch:2,...overrides});
 try {
   counts.jsHookProcesses++;const output=await runChild(f,process.execPath,[script],stdin('Please review the support tickets'));
   assert.equal(capture.seen.length,1);const p=capture.seen[0].params;
   assert.equal(p.message,'Please review the support tickets');assert.equal(p.trigger,'user');
   const digest=(domain,value)=>createHmac('sha256',f.credentials[host].token).update(JSON.stringify([domain,value])).digest('hex');
   assert.equal(p.delegate_id,digest('delegate',JSON.stringify(['synthetic-agent',null])));
   assert.equal(p.context_id,digest('context',JSON.stringify(['synthetic-context',2])));
   assert(!JSON.stringify(p).includes(f.credentials[host].token));
   if(host==='codex'){
     assert.equal(p.preload,'auto');assert.equal(p.session_id,createHmac('sha256',f.credentials[host].token).update('synthetic-session').digest('hex'));
     assert.match(p.delegate_id,/^[0-9a-f]{64}$/);assert.match(p.context_id,/^[0-9a-f]{64}$/);
     assert(!JSON.stringify(p).includes('synthetic-session'));assert(!JSON.stringify(p).includes('synthetic-agent'));
     const n=capture.seen.length;counts.jsHookProcesses++;const silent=await runChild(f,process.execPath,[script],stdin('[$issue-triage](/synthetic/SKILL.md)'));
     assert.equal(silent,'');assert.equal(capture.seen.length,n);
   } else {assert.equal(p.session_id,'synthetic-session')}
   const n=capture.seen.length;counts.jsHookProcesses++;await runChild(f,process.execPath,[script],stdin('x'.repeat(5000),{session_id:'x'.repeat(129)}));
   assert.equal(capture.seen.length,n+1);assert.equal(capture.seen.at(-1).params.message.length,4000);assert.equal(capture.seen.at(-1).params.session_id,undefined);assert.equal(capture.seen.at(-1).params.delegate_id,undefined);assert.equal(capture.seen.at(-1).params.context_id,undefined);
   let explicitOutput=null;
   if(hintTests) {
     const explicit=host==='codex'?'$issue-triage':'/issue-triage';
     counts.jsHookProcesses++;const reply=await runChild(f,process.execPath,[script],stdin(explicit));
     const parsed=JSON.parse(reply);assert.match(parsed.hookSpecificOutput.additionalContext,/issue-triage/);explicitOutput=reply;
     counts.jsHookProcesses++;const longReply=await runChild(f,process.execPath,[script],stdin(host==='codex'?'$long-procedure':'/long-procedure'));
     assert.match(JSON.parse(longReply).hookSpecificOutput.additionalContext,/long-procedure/);
     explicitOutput+=longReply;
   }
   if(preloadTests) {
     const text=output ? JSON.parse(output).hookSpecificOutput.additionalContext : '';
     assert(!text.includes('Preloaded skill:'),'unapproved no-config request must not preload');
   }
   writeFileSync(token,'0'.repeat(64)+'\n',{mode:0o600});
   counts.jsHookProcesses++;const denied=await runChild(f,process.execPath,[script],stdin('Please review the support tickets'));
   assert.match(JSON.parse(denied).hookSpecificOutput.additionalContext,/Skill vault/);
   counts.adapterProbes++;return {output,explicitOutput,first:capture.seen[0].params};
 } finally {await capture.close()}
}
async function hermesProbe(app) {
 const capture=await tap(app);const token=join(f.home,`${app.kind}-hermes.token`);writeFileSync(token,f.credentials.hermes.token+'\n',{mode:0o600});
 try {
  counts.hermesProcesses++;const stdout=await runChild(f,python,['-B',join(import.meta.dirname,'hermes-driver.py'),join(base,'integrations/hermes/__init__.py'),f.vault,capture.url,token],'');
  const result=JSON.parse(stdout);assert.equal(result.calls,3);assert.equal(capture.seen.length,3,'invalid requests must not reach the gateway');
  const p=capture.seen.map(x=>x.params);
  assert.equal(p[0].message,'Please review the support tickets');assert.equal(p[0].preload,'only');assert.equal(p[0].trigger,'user');
  assert.match(p[0].session_id,/^[0-9a-f]{64}$/);assert.equal(p[0].session_id,p[1].session_id);assert.notEqual(p[0].session_id,p[2].session_id);
  assert(!JSON.stringify(p).includes('synthetic-session'));
  assert.equal(p[0]._meta[view].model_invocable,true);assert(p[0]._meta[view].only.some(([name])=>name==='issue-triage'));
  if(preloadTests)assert.deepStrictEqual(result.outputs,[false,false,false],'no approved preload is configured');
  return {params:p.map(({session_id,...rest})=>rest),outputs:result.outputs};
 } finally {await capture.close()}
}
try {
 for(const a of apps)await a.start({THEHIVECOMB_ROSETTA:'1'});
 for(const host of ['codex','claude','hermes']) {
  const loaded=await pair(`${host}/load`,tool('load',{name:'issue-triage'}),{host},r=>assert.equal(structured(r).body,issue.body));
  const resource=structured(loaded).resources.find(x=>x.path==='templates/rules.md');assert(resource);
  await pair(`${host}/read-resource`,tool('read_resource',{handle:resource.handle}),{host},r=>assert.match(JSON.stringify(r.json),/Regra 1/));
  await pair(`${host}/long`,tool('load',{name:'long-procedure'}),{host},r=>assert.equal(structured(r).body,long.body));
  const longResource=(await apps[0].request(tool('load',{name:'long-procedure'}),{host})).json.result.structuredContent.resources.find(x=>x.path==='templates/plan.md');
  await pair(`${host}/long-attachment`,tool('read_resource',{handle:longResource.handle}),{host},r=>assert.match(JSON.stringify(r.json),/Attachment line 140/));
  for(const name of ['$issue-triage','/issue-triage'])await pair(`${host}/explicit/${name}`,tool('load',{name}),{host},r=>assert.equal(structured(r).status,'ok'));
  await Promise.all(apps.map(a=>a.scope(['factura'],host)));
  await pair(`${host}/scope-denied`,tool('load',{name:'issue-triage'}),{host},r=>{assert.equal(structured(r).status,'not_found');assertNoLeak(r)});
  await pair(`${host}/resource-denied`,tool('read_resource',{handle:resource.handle}),{host},r=>{assert.equal(structured(r).status,'not_found');assert.equal(structured(r).reason,'unknown_handle');assertNoLeak(r)});
  await pair(`${host}/scope-allowed`,tool('load',{name:'factura'}),{host},r=>assert.equal(structured(r).status,'ok'));
  await Promise.all(apps.map(a=>a.scope(null,host)));
  await pair(`${host}/view-denied`,rpc('tools/call',{name:'load',arguments:{name:'issue-triage'},_meta:{[view]:{except:['issue-triage']}}}),{host},r=>{assert.equal(structured(r).status,'not_found');assertNoLeak(r)});
 }
 await Promise.all(apps.map(a=>a.scope(['factura'],'codex')));
 await pair('cross-host/codex-denied',tool('load',{name:'issue-triage'}),{host:'codex'},r=>{assert.equal(structured(r).status,'not_found');assertNoLeak(r)});
 await pair('cross-host/claude-allowed',tool('load',{name:'issue-triage'}),{host:'claude'},r=>assert.equal(structured(r).status,'ok'));
 await Promise.all(apps.map(a=>a.scope(null,'codex')));
 for(const host of ['codex','claude','hermes'])await pair(`${host}/invalid-token`,tool('load',{name:'issue-triage'}),{host,headers:{authorization:'Bearer '+'0'.repeat(64)}},r=>assert.equal(r.code,401));
 for(const host of ['codex','claude']){
  const ref=await hookProbe(apps[0],host,0);const candidate=await hookProbe(apps[1],host,1);
  try {assert.equal(candidate.output,ref.output);assert.equal(candidate.explicitOutput,ref.explicitOutput);assert.deepStrictEqual(candidate.first,ref.first)} catch {differences.push(`${host}/distributed-hook`)}
 }
 const hr=await hermesProbe(apps[0]),hc=await hermesProbe(apps[1]);
 try{assert.deepStrictEqual(hc,hr)}catch{differences.push('hermes/distributed-hook')}
 for(const app of apps)assert.equal(await app.revoke('hermes'),true);
 await pair('hermes/revoked',tool('load',{name:'issue-triage'}),{host:'hermes'},r=>assert.equal(r.code,401));
 await pair('codex/after-hermes-revoke',tool('load',{name:'issue-triage'}),{host:'codex'},r=>assert.equal(structured(r).status,'ok'));
} finally {
 await Promise.all(apps.map(a=>a.stop()));
 if(priorBinary===undefined)delete process.env.COMB_BINARY;else process.env.COMB_BINARY=priorBinary;
}
console.log(JSON.stringify({candidate_sha256:before,counts,hintTests,preloadTests,differences}));
if(differences.length)process.exitCode=1;

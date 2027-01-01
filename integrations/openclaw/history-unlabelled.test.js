import test from 'node:test';
import assert from 'node:assert/strict';
import { caseIdentifiers, referenceCase } from './index.js';

test('unlabelled initial identifier must be unique and cannot route a follow-up alone',()=>{
 assert.equal(caseIdentifiers('Preciso de ajuda com TX78A1 em faturação.', true), 'TX78A1');
 assert.equal(caseIdentifiers('Preciso de ajuda com TX78A1 em faturação.'), null);
 assert.equal(caseIdentifiers('Preciso de ajuda com TX78A1 e XY99B2.', true), null);
 assert.equal(caseIdentifiers('Preciso de ajuda com tx78a1.', true), null);
 assert.equal(caseIdentifiers('Preciso de ajuda com TX78A1.\n\nCorrige para XY99B2.', true), null);
 assert.equal(referenceCase('Repete os passos para TX78A1 anteriores?'), null);
 assert.equal(referenceCase('Repete os passos do caso TX78A1 que referi antes?'), 'TX78A1');
});

for (const profile of ['gemma','luna','haiku']) test(profile+' revalidates unlabelled initial association before reuse', async()=>{
 const {createServer}=await import('node:http'); const {once}=await import('node:events');
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');const {default:plugin}=await import('./index.js');
 const dir=await mkdtemp(join(tmpdir(),'comb-ref-test-'));const token=join(dir,'token');await writeFile(token,'fixture');const handle='v:0123456789abcdef01234567';let calls=[],revoked=false,changed=false;
 const server=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const request=JSON.parse(raw);calls.push(request);let result={status:'ok'};
 if(request.method==='theangryskills/hint')result={status:'ok',action:'hint',why:'preload',skill:'example',handle,selection_only:true,inline_preload:'comb-v1',inline:{status:'ok',name:'example',handle,body:'Compiled instructions.',resources_total:0,receipt:'0123456789abcdef0123456789abcdef'},delivery_plan:{profile,compiled:true,structured:true,guidance:'Return just the requested JSON.'}};
 if(request.method==='tools/call')result={structuredContent:revoked?{status:'denied'}:{status:'ok',name:'example',handle:changed?'v:111111111111111111111111':handle,revision:'123',body:'Authorized instructions.',resources_total:0,resources:[]}};
 res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id:request.id,result}));});server.listen(0,'127.0.0.1');await once(server,'listening');
 const old={};for(const k of ['COMB_REFERENCE_RECALL','COMB_MODEL_ADAPT','COMB_MODEL_PROFILE'])old[k]=process.env[k];Object.assign(process.env,{COMB_REFERENCE_RECALL:'1',COMB_MODEL_ADAPT:'1',COMB_MODEL_PROFILE:profile});
 try{const hooks={};plugin.register({config:{agents:{defaults:{skills:['example']}}},pluginConfig:{gatewayUrl:`http://127.0.0.1:${server.address().port}/mcp`,tokenFile:token,hintSource:'gateway',preload:true,inlinePreload:true},logger:{info(){},warn(){}},registerTool(){},on(n,f){hooks[n]=f}});
 const ctx={agentId:'main',sessionId:'reference-session',sessionKey:'agent:main:reference',runId:'initial'};const run=async(q,c)=>hooks.before_prompt_build({prompt:q,currentUserMessage:q,messages:[]},c);
 const first='Preciso de ajuda com AX8Z87 em entregas. Qual é o procedimento?\n\nReturn only a JSON object.';const follow='Voltando ao caso AX8Z87 que referi antes, qual é o procedimento aplicável a esse caso?\n\nReturn only a JSON object.';
 assert.match((await run(first,ctx)).prependContext,/Compiled instructions/);await hooks.agent_end({success:false},ctx);calls=[];
 await run(follow,{...ctx,runId:'not-completed'});assert.equal(calls.filter(c=>c.method==='theangryskills/hint').length,1);
 await run(first,{...ctx,runId:'initial-success'});await hooks.agent_end({success:true},{...ctx,runId:'initial-success'});calls=[];
 const recalled=(await run(follow,{...ctx,runId:'follow'})).prependContext;assert.doesNotMatch(recalled,/Compiled instructions/);assert.match(recalled,/Authorized instructions[\s\S]*revalidated for AX8Z87/);assert.equal(calls.filter(c=>c.method==='theangryskills/hint').length,0);assert.equal(calls.filter(c=>c.method==='tools/call').length,1);
 calls=[]; await run(follow,{...ctx,sessionId:'other-session',runId:'other'});assert.equal(calls.filter(c=>c.method==='theangryskills/hint').length,1);
 calls=[];await run(follow,{...ctx,runId:'changed-view',runtimeConfig:{agents:{defaults:{skills:[]}}}});assert.equal(calls.filter(c=>c.method==='tools/call').length,0);
 revoked=true;calls=[];assert.equal(await run(follow,{...ctx,runId:'denied'}),undefined);assert.equal(calls.filter(c=>c.method==='theangryskills/hint').length,0);
 revoked=false;changed=true;assert.equal(await run(follow,{...ctx,runId:'changed'}),undefined);changed=false;hooks.after_compaction({},ctx);calls=[];await run(follow,{...ctx,runId:'compacted'});assert.equal(calls.filter(c=>c.method==='theangryskills/hint').length,1);
 }finally{server.closeAllConnections();server.close();for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;await rm(dir,{recursive:true,force:true});}
});

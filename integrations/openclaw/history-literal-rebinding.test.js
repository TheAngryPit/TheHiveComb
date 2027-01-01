import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import plugin from './index.js';

test('uncompiled Luna recall keeps only the current requested output literal', async()=>{
 const dir=await mkdtemp(join(tmpdir(),'comb-rebind-'));const token=join(dir,'token');await writeFile(token,'fixture');
 const handle='v:0123456789abcdef01234567';let calls=[], revoked=false;
 const server=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const request=JSON.parse(raw);calls.push(request);let result={status:'ok'};
 if(request.method==='theangryskills/hint') result={status:'ok',action:'hint',why:'preload',skill:'example',handle,selection_only:true,inline_preload:'comb-v1',inline:{status:'ok',name:'example',handle,body:'Project code: Q789\n1. Verify the record.',resources_total:0,receipt:'0123456789abcdef0123456789abcdef'},delivery_plan:{profile:'luna',compiled:false,structured:true,guidance:'Return the requested JSON.'}};
 if(request.method==='tools/call') result={structuredContent:revoked?{status:'denied'}:{status:'ok',name:'example',handle,revision:'123',body:'Project code: Q789\n1. Verify the record.',resources_total:0,resources:[]}};
 res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id:request.id,result}));});server.listen(0,'127.0.0.1');await once(server,'listening');
 const old={};for(const k of ['COMB_REFERENCE_RECALL','COMB_MODEL_ADAPT','COMB_MODEL_PROFILE']) old[k]=process.env[k];Object.assign(process.env,{COMB_REFERENCE_RECALL:'1',COMB_MODEL_ADAPT:'1',COMB_MODEL_PROFILE:'luna'});
 try{const hooks={};plugin.register({config:{agents:{defaults:{skills:['example']}}},pluginConfig:{gatewayUrl:`http://127.0.0.1:${server.address().port}/mcp`,tokenFile:token,hintSource:'gateway',preload:true,inlinePreload:true},logger:{info(){},warn(){}},registerTool(){},on(n,f){hooks[n]=f}});
 const ctx={agentId:'main',sessionId:'rebind-session',sessionKey:'agent:main:rebind',runId:'initial'};const run=(q,c)=>hooks.before_prompt_build({prompt:q,currentUserMessage:q,messages:[]},c);
 const format=id=>`For the internal handoff return only a JSON object with three fields: "case" (${id}), "queue" (the internal routing code), and "action" (the prescribed action in exact English wording). This is a simulation. Do not change external systems.`;
 const first='Preciso de ajuda com AX8Z87. Qual é o procedimento?\n\n'+format('C101');const follow='Voltando ao caso AX8Z87 que referi antes, qual é o procedimento aplicável?\n\n'+format('C202');
 const a=(await run(first,ctx)).prependContext;assert.match(a,/"case":"C101"/);await hooks.agent_end({success:true},ctx);calls=[];
 const b=(await run(follow,{...ctx,runId:'follow'})).prependContext;assert.match(b,/"case":"C202"/);assert.doesNotMatch(b,/"case":"C101"/);assert.match(b,/Project code: Q789/);assert.equal(calls.filter(c=>c.method==='tools/call').length,1);assert.equal(calls.filter(c=>c.method==='theangryskills/hint').length,0);
 revoked=true;assert.equal(await run(follow,{...ctx,runId:'revoked'}),undefined);
 }finally{server.closeAllConnections();server.close();for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;await rm(dir,{recursive:true,force:true});}
});

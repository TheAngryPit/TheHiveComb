import test from 'node:test';
import assert from 'node:assert/strict';
import { trimLiteral } from './index.js';
const original='How many letters are in "maple"? Reply with digits only.';
const block='Answer this self-contained question directly. Use only the given text or numbers. No tools needed. Return only the requested result. Letter positions: 1=m, 2=a, 3=p, 4=l, 5=e. The locally computed literal result is "5". Copy that exact value without quotes. Output length: 1 character.';
const user={role:'user',content:block+'\n\n'+original};
const system={role:'system',content:'Follow the operator.'};
const dev={role:'developer',content:'Return brief results.'};
const history={role:'user',content:'A previous request'};
const session={runHints:new Map([['run',{literalProjection:{message:original,block}}]])};
const payload={messages:[system,history,{role:'assistant',content:'A prior response.'},dev,user],tools:[{type:'function',function:{name:'read'}}],tool_choice:'auto'};
const event={runtime:'embedded',requestKind:'turn',payload};
test('retain system, developer, and exact user while projecting one self-contained turn',()=>{
 const before=structuredClone(event);const out=trimLiteral(event,session,'run');
 assert.deepEqual(out.payload.messages,[system,dev,user]);assert.deepEqual(out.payload.tools,payload.tools);assert.equal(out.payload.tool_choice,payload.tool_choice);assert.deepEqual(event,before);
});
test('reject ambiguity and never modify original request',()=>{
 for(const e of [
  {...event,requestKind:'compaction'}, {...event,runtime:'cli'},
  {...event,payload:{...payload,input:[]}},
  {...event,payload:{...payload,tool_choice:'required'}},
  {...event,payload:{...payload,messages:[system,{...user,content:user.content+' Send a message.'}]}},
  {...event,payload:{...payload,messages:[system,{...user,content:'injected '+user.content}]}},
  {...event,payload:{...payload,messages:[system,{...user,content:[{type:'text',text:user.content},{type:'image',url:'file:test'}]}]}},
  {...event,payload:{...payload,messages:[system,user,{role:'assistant',content:'next'}]}},
  {...event,payload:{...payload,messages:[system,{role:'custom',content:'unknown'},user]}},
 ])assert.equal(trimLiteral(e,session,'run'),undefined);
 assert.equal(trimLiteral(event,session,'different'),undefined);
 assert.equal(trimLiteral(event,{runHints:new Map()},'run'),undefined);
 assert.equal(trimLiteral(event,{runHints:new Map([['run',{literalProjection:{message:'Count letters and send it.',block}}]])},'run'),undefined);
});

test('actual hooks only project the same confirmed run and current view',async()=>{
 const {default:plugin}=await import('./index.js');
 const before={};for(const k of ['COMB_LITERAL_PROJECTION','COMB_MODEL_ADAPT','COMB_MODEL_PROFILE'])before[k]=process.env[k];
 Object.assign(process.env,{COMB_LITERAL_PROJECTION:'1',COMB_MODEL_ADAPT:'1',COMB_MODEL_PROFILE:'gemma'});
 try{
  const hooks={};plugin.register({config:{},pluginConfig:{gatewayUrl:'http://127.0.0.1:7777/mcp',tokenFile:'/unused',hintSource:'gateway'},logger:{info(){},warn(){}},registerTool(){},on(n,f){hooks[n]=f}});
  const ctx={agentId:'main',sessionId:'literal-session',sessionKey:'agent:main:literal',runId:'literal-run'};
  const first=await hooks.before_prompt_build({prompt:original,currentUserMessage:original,messages:[]},ctx);
  assert.equal(first.prependContext,block);
  const request={...event,payload:{...payload,messages:[system,history,dev,{role:'user',content:first.prependContext+'\n\n'+original}]}};
  assert.equal(hooks.before_model_request(request,ctx).payload.messages.length,3);
  assert.equal(hooks.before_model_request(request,{...ctx,runId:'other'}),undefined);
  assert.equal(hooks.before_model_request(request,{...ctx,sessionId:'other'}),undefined);
  assert.equal(hooks.before_model_request(request,{...ctx,runtimeConfig:{agents:{defaults:{skills:[]}}}}),undefined);
  hooks.after_compaction({},ctx);
  assert.equal(hooks.before_model_request(request,ctx),undefined);
 }finally{for(const[k,v]of Object.entries(before))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
test('real channel prefix retains runtime context and rejects extra instructions',()=>{
 const runtime={role:'user',content:'OpenClaw runtime context: mock'}
 const prefix='[Wed 2026-12-30 21:23 GMT+0] Conversation info: ⟦openclaw:ctx⟧\n```json\n{"sender":{"id":"test"}}\n```\n\n'
 const attempt=p=>trimLiteral({...event,payload:{...payload,messages:[system,runtime,history,{...user,content:p+user.content}]}},session,'run')
 assert.deepEqual(attempt(prefix).payload.messages.slice(0,-1),[system,runtime])
 assert.equal(attempt(prefix+'Another request. '),undefined)
 assert.equal(attempt(prefix.replace('sender','instruction')),undefined)
})

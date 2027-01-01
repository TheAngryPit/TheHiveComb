import test from 'node:test';
import assert from 'node:assert/strict';
import plugin, { createJsonDelivery } from './index.js';

const actualBinary = process.env.COMB_TEST_GATEWAY;
const binary = actualBinary || '/bin/false';
const env = { COMB_MODEL_ADAPT: '1', COMB_DELIVERY_BINARY: binary };
const ctx = { agentId:'main', sessionKey:'agent:main:isolated', runId:'run-1' };
const output = { kind:'final', sessionKey:ctx.sessionKey, runId:ctx.runId, payload:{text:'```json\n{"x":"test."}\n```'} };

test('removes only a verified JSON fence on the matching channel response', { skip: !actualBinary }, async () => {
  const hook=createJsonDelivery({env});
  hook.remember(ctx);
  assert.deepEqual(await hook.deliver(output, ctx), {payload:{text:'{"x":"test."}'}});
  assert.equal(await hook.deliver(output, ctx), undefined);
});

test('preserves ambiguous, invalid, duplicate, foreign and multi-part outputs', { skip: !actualBinary }, async () => {
  const hook=createJsonDelivery({env});
  hook.remember(ctx);
  for (const text of ['before\n```json\n{}\n```', '```json\n{"x":1,"x":2}\n```', '```json\n[1]\n```', '{}', '```json\n{}\n```\nafter']) {
    assert.equal(await hook.deliver({...output,payload:{text}}, ctx), undefined);
  }
  for (const event of [
    {...output,runId:'other'}, {...output,sessionKey:'agent:other:isolated'}, {...output,kind:'tool'},
    {...output,payload:{...output.payload,mediaUrls:['fixture']}},
    {...output,payload:{...output.payload,isError:true}},
  ]) assert.equal(await hook.deliver(event, ctx), undefined);
  assert.equal((await hook.deliver(output, ctx)).payload.text, '{"x":"test."}');
});

test('requires explicit operator opt-in, scoped identity, live state and bounded single-use', async () => {
  const inactive=createJsonDelivery({env:{...env,COMB_MODEL_ADAPT:'0'}});
  inactive.remember(ctx);
  assert.equal(await inactive.deliver(output,ctx), undefined);
  const badPath=createJsonDelivery({env:{...env,COMB_DELIVERY_BINARY:'relative'}});
  badPath.remember(ctx);
  assert.equal(await badPath.deliver(output,ctx), undefined);
  let time=0;
  const hook=createJsonDelivery({env,now:()=>time});
  hook.remember({...ctx,agentId:'other'});
  assert.equal(await hook.deliver(output,ctx), undefined);
  hook.remember(ctx);
  time=300_001;
  assert.equal(await hook.deliver(output,ctx), undefined);
  hook.remember(ctx);
  hook.cancel(ctx);
  assert.equal(await hook.deliver(output,ctx), undefined);
});

test('keeps content on binary failure, altered output or invalidated in-flight work', async () => {
  let release;
  const hook=createJsonDelivery({env,execute:()=>new Promise(r=>{ release=r; })});
  hook.remember(ctx);
  const result=hook.deliver(output,ctx);
  assert.equal(await hook.deliver(output,ctx), undefined);
  hook.cancel(ctx);
  release('{"x":"test."}');
  assert.equal(await result, undefined);
  const altered=createJsonDelivery({env,execute:async()=>'{"x":"changed"}'});
  altered.remember(ctx);
  assert.equal(await altered.deliver(output,ctx), undefined);
  const fails=createJsonDelivery({env,execute:async()=>{throw Error('offline')}});
  fails.remember(ctx);
  assert.equal(await fails.deliver(output,ctx), undefined);
});

test('registers the supported channel hook', () => {
  const names=[];
  const before={COMB_MODEL_ADAPT:process.env.COMB_MODEL_ADAPT,COMB_DELIVERY_BINARY:process.env.COMB_DELIVERY_BINARY};
  try {
    delete process.env.COMB_MODEL_ADAPT;
    plugin.register({registerTool(){},on(name){if(name==='reply_payload_sending') throw Error('unsupported hook')}});
    Object.assign(process.env,env);
    plugin.register({registerTool(){},on(name){names.push(name)}});
    assert.ok(names.includes('reply_payload_sending'));
  } finally {for (const [k,v] of Object.entries(before)) {if(v===undefined) delete process.env[k]; else process.env[k]=v;}}
});

test('installed OpenClaw channel dispatcher applies the plugin hook', { skip: !process.env.OPENCLAW_TEST_DELIVERY_MODULE || !actualBinary }, async () => {
  const {pathToFileURL} = await import('node:url');
  const {n: applyReplyPayloadSendingHook} = await import(pathToFileURL(process.env.OPENCLAW_TEST_DELIVERY_MODULE));
  const hook=createJsonDelivery({env});
  hook.remember(ctx);
  const host={hasHooks:name=>name==='reply_payload_sending',runReplyPayloadSending:(event,context)=>hook.deliver(event,context)};
  const response=await applyReplyPayloadSendingHook({payload:output.payload,hook:{kind:'final',sessionKey:ctx.sessionKey,runId:ctx.runId,context:ctx}},host);
  assert.equal(response.cancelled,false);
  assert.equal(response.payload.text,'{"x":"test."}');
});

test('real plugin preload arms the installed channel dispatcher for the same turn', { skip: !process.env.OPENCLAW_TEST_DELIVERY_MODULE || !actualBinary }, async () => {
  const {createServer} = await import('node:http');
  const {once} = await import('node:events');
  const {mkdtemp, writeFile, rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {pathToFileURL} = await import('node:url');
  const {n: applyReplyPayloadSendingHook} = await import(pathToFileURL(process.env.OPENCLAW_TEST_DELIVERY_MODULE));
  const dir=await mkdtemp(join(tmpdir(),'comb-json-hook-'));
  const token=join(dir,'token'); await writeFile(token,'fixture-token');
  const handle='v:0123456789abcdef01234567';
  let resourceCount=0;
  const server=createServer(async(req,res)=>{
    const chunks=[]; for await (const chunk of req) chunks.push(chunk);
    const request=JSON.parse(Buffer.concat(chunks).toString());
    const result=request.method==='theangryskills/hint' ? {
      status:'ok',action:'hint',why:'preload',skill:'sample',handle,selection_only:true,
      inline_preload:'comb-v1',inline:{status:'ok',name:'sample',handle,body:'Use the given data.',resources_total:resourceCount,receipt:'0123456789abcdef0123456789abcdef'},
    } : {status:'ok'};
    res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({jsonrpc:'2.0',id:request.id,result}));
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const previous={COMB_MODEL_ADAPT:process.env.COMB_MODEL_ADAPT,COMB_DELIVERY_BINARY:process.env.COMB_DELIVERY_BINARY};
  Object.assign(process.env,env);
  try {
    const hooks={};
    plugin.register({config:{},pluginConfig:{gatewayUrl:`http://127.0.0.1:${server.address().port}/mcp`,tokenFile:token,hintSource:'gateway',preload:true,inlinePreload:true},logger:{info(){},warn(){}},registerTool(){},on(name,fn){hooks[name]=fn}});
    const prompt='Apply the procedure. Return only a JSON object';
    const turn={prompt,currentUserMessage:prompt,messages:[]};
    const turnCtx={...ctx,sessionId:'session-1'};
    const preloaded=await hooks.before_prompt_build(turn,turnCtx);
    assert.match(preloaded.prependContext,/Preloaded skill: sample/);
    const host={hasHooks:name=>name==='reply_payload_sending',runReplyPayloadSending:hooks.reply_payload_sending};
    const response=await applyReplyPayloadSendingHook({payload:output.payload,hook:{kind:'final',sessionKey:ctx.sessionKey,runId:ctx.runId,context:ctx}},host);
    assert.equal(response.payload.text,'{"x":"test."}');
    const again=await applyReplyPayloadSendingHook({payload:output.payload,hook:{kind:'final',sessionKey:ctx.sessionKey,runId:ctx.runId,context:ctx}},host);
    assert.equal(again.payload.text,output.payload.text);
    resourceCount=1;
    const next={...turnCtx,runId:'run-2'};
    assert.match((await hooks.before_prompt_build(turn,next)).prependContext,/sample/);
    const noTransform=await applyReplyPayloadSendingHook({payload:output.payload,hook:{kind:'final',sessionKey:ctx.sessionKey,runId:next.runId,context:next}},host);
    assert.equal(noTransform.payload.text,output.payload.text);
    resourceCount=0;
    const noJson={...turnCtx,runId:'run-3'};
    await hooks.before_prompt_build({prompt:'Apply the procedure.',currentUserMessage:'Apply the procedure.',messages:[]},noJson);
    const unchanged=await applyReplyPayloadSendingHook({payload:output.payload,hook:{kind:'final',sessionKey:ctx.sessionKey,runId:noJson.runId,context:noJson}},host);
    assert.equal(unchanged.payload.text,output.payload.text);
  } finally {
    server.closeAllConnections();server.close();
    for (const [k,v] of Object.entries(previous)) { if(v===undefined) delete process.env[k]; else process.env[k]=v; }
    await rm(dir,{recursive:true,force:true});
  }
});

test('Blood subprocess receives no inherited secrets', async () => {
  const {mkdtemp, writeFile, readFile, rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const dir=await mkdtemp(join(tmpdir(),'comb-json-env-'));
  const executable=join(dir,'fixture');
  const snapshot=join(dir,'environment');
  const old=process.env.COMB_TEST_PARENT_SECRET;
  process.env.COMB_TEST_PARENT_SECRET='synthetic-parent-secret';
  try {
    await writeFile(executable, `#!/bin/sh\n/usr/bin/env > '${snapshot}'\nprintf '%s' '{"x":"test."}'\n`, {mode:0o700});
    const hook=createJsonDelivery({env:{...env,COMB_DELIVERY_BINARY:executable}});
    hook.remember(ctx);
    assert.equal((await hook.deliver(output,ctx)).payload.text,'{"x":"test."}');
    const observed=await readFile(snapshot,'utf8');
    assert.doesNotMatch(observed,/COMB_TEST_PARENT_SECRET|synthetic-parent-secret/);
  } finally {
    if(old===undefined) delete process.env.COMB_TEST_PARENT_SECRET; else process.env.COMB_TEST_PARENT_SECRET=old;
    await rm(dir,{recursive:true,force:true});
  }
});

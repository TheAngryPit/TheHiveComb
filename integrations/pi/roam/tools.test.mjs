import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createToolCaller } from './tools.mjs';

test('native search and load use only the authorized session and discard data on withdrawal', async () => {
  const seen = [];
  let afterResponse = () => {};
  let gatewayAuthorized = true;
  const server = createServer(async (req,res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    seen.push({token:req.headers.authorization, ...request});
    if (!gatewayAuthorized) {res.writeHead(401);return res.end();}
    const secret = req.headers.authorization === 'Bearer vault-a' ? 'VAULT-A' : 'VAULT-B';
    afterResponse();
    res.writeHead(200, {'content-type':'application/json'});
    res.end(JSON.stringify({jsonrpc:'2.0',id:1,result:{content:[{type:'text',text:secret}],structuredContent:{secret}}}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  let active = true;
  let conversation = 1;
  const endpoint = `http://127.0.0.1:${server.address().port}/mcp`;
  const bindings = {a:{url:endpoint,token:'vault-a',hash:'a'}, b:{url:endpoint,token:'vault-b',hash:'b'}};
  const scope = () => ({session:'a',main:'1'});
  const bind = (get,api) => active && get()?.main === String(api.conversationId) ? bindings[get().session] : undefined;
  const call = createToolCaller(scope,bind);
  try {
    assert.equal((await call('search',{query:'route outage'},{conversationId:1})).structuredContent.secret,'VAULT-A');
    assert.equal(seen[0].method,'tools/call');
    assert.deepEqual(seen[0].params,{name:'search',arguments:{query:'route outage'}});
    await assert.rejects(call('load',{name:'shared'},{conversationId:2}),/unavailable/);
    assert.equal(seen.length,1);
    active = false;
    await assert.rejects(call('load',{name:'shared'},{conversationId:1}),/unavailable/);
    assert.equal(seen.length,1);
    active = true;
    afterResponse = () => {active = false};
    await assert.rejects(call('load',{name:'shared'},{conversationId:1}),/unavailable/);
    active = true;
    afterResponse = () => {};
    const callB = createToolCaller(() => ({session:'b',main:'2'}),bind);
    assert.equal((await callB('load',{name:'shared'},{conversationId:2})).structuredContent.secret,'VAULT-B');
    assert.equal(seen.at(-1).token,'Bearer vault-b');
    gatewayAuthorized = false;
    await assert.rejects(call('load',{name:'shared'},{conversationId:1}),/unavailable/);
    gatewayAuthorized = true;
    assert.equal((await callB('load',{name:'shared'},{conversationId:2})).structuredContent.secret,'VAULT-B');
    await assert.rejects(call('load',{name:'x',handle:'y'},{conversationId:1}),/invalid/i);
    await assert.rejects(call('delete',{name:'x'},{conversationId:1}),/invalid/i);
  } finally {server.closeAllConnections();server.close();await once(server,'close');}
});

test('native tools reject redirects, bad server replies and non-loopback endpoints', async () => {
  const redirect = createServer((req,res) => {res.writeHead(307,{location:'http://example.test/'});res.end()});
  redirect.listen(0,'127.0.0.1');await once(redirect,'listening');
  const binding = {url:`http://127.0.0.1:${redirect.address().port}/mcp`,token:'token',hash:'h'};
  const call = createToolCaller(() => ({session:'a',main:'1'}),() => binding);
  try {
    await assert.rejects(call('search',{query:'route'},{conversationId:1}),/unavailable/);
    binding.url = 'https://example.test/mcp';
    await assert.rejects(call('search',{query:'route'},{conversationId:1}),/unavailable/);
  } finally {redirect.close();await once(redirect,'close');}
});

test('native tools reject failed and mismatched JSON-RPC replies', async () => {
  let value = {jsonrpc:'2.0',id:2,result:{content:[{type:'text',text:'PRIVATE'}]}};
  const server = createServer((req,res) => {
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify(value));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const binding = {url:`http://127.0.0.1:${server.address().port}/mcp`,token:'token',hash:'h'};
  const call = createToolCaller(() => ({session:'a',main:'1'}),() => binding);
  try {
    await assert.rejects(call('load',{name:'shared'},{conversationId:1}),/unavailable/);
    value = {jsonrpc:'2.0',id:1,result:{isError:true,content:[{type:'text',text:'PRIVATE'}]}};
    await assert.rejects(call('load',{name:'shared'},{conversationId:1}),/unavailable/);
    value = {jsonrpc:'2.0',id:1,error:{message:'PRIVATE'}};
    await assert.rejects(call('load',{name:'shared'},{conversationId:1}),/unavailable/);
  } finally {server.closeAllConnections();server.close();await once(server,'close');}
});

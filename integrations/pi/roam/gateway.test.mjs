import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { preload } from './gateway.mjs';

test('preload scopes requests and accepts only a successful authorized result', async () => {
  const requests = [];
  let response = { jsonrpc: '2.0', id: 1, result: { status: 'ok', action: 'hint', why: 'preload', text: 'Route to on-call.' } };
  let status = 200;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ headers: req.headers, body: JSON.parse(body) });
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(response));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const call = (overrides = {}) => preload({ url, token: 'test-token', session: 'private-session', query: 'Please route this outage', ...overrides });
  try {
    assert.equal(await call(), 'Route to on-call.');
    assert.equal(requests[0].headers.authorization, 'Bearer test-token');
    assert.equal(requests[0].body.method, 'theangryskills/hint');
    assert.equal(requests[0].body.params.preload, 'only');
    assert.deepEqual(requests[0].body.params._meta, { 'theangryskills/view': { model_invocable: true } });
    assert.match(requests[0].body.params.session_id, /^[0-9a-f]{64}$/);
    assert(!JSON.stringify(requests[0].body).includes('private-session'));
    await call({ context: 'turn-one' });
    await call({ context: 'turn-two' });
    assert.equal(requests[1].body.params.session_id, requests[2].body.params.session_id);
    assert.notEqual(requests[1].body.params.context_id, requests[2].body.params.context_id);
    assert(!JSON.stringify(requests[1].body).includes('turn-one'));
    await call({ session: 'another-session', context: 'turn-one' });
    assert.notEqual(requests[1].body.params.session_id, requests[3].body.params.session_id);
    assert.notEqual(requests[1].body.params.context_id, requests[3].body.params.context_id);
    status = 401;
    assert.equal(await call(), undefined);
    status = 200;
    response = { jsonrpc: '2.0', id: 1, result: { status: 'ok', action: 'quiet', why: 'no_fit' } };
    assert.equal(await call(), undefined);
    response = { jsonrpc: '2.0', id: 2, result: { status: 'ok', action: 'hint', why: 'preload', text: 'wrong id' } };
    assert.equal(await call(), undefined);
    response = { jsonrpc: '2.0', id: 1, result: { status: 'ok', action: 'hint', why: 'preload', text: 'x'.repeat(32001) } };
    assert.equal(await call(), undefined);
    const count = requests.length;
    assert.equal(await call({ url: 'http://example.com:123/mcp' }), undefined);
    assert.equal(await call({ query: '/skill:secret' }), undefined);
    assert.equal(await call({ signal: AbortSignal.abort() }), undefined);
    assert.equal(requests.length, count);
  } finally { server.close(); await once(server, 'close'); }
});

test('preload rejects redirects without sending the token to the redirect target', async () => {
  let targetCalled = false;
  const target = createServer((req, res) => { targetCalled = true; res.end(); });
  target.listen(0, '127.0.0.1');
  await once(target, 'listening');
  const redirect = createServer((req, res) => {
    res.writeHead(307, { location: `http://127.0.0.1:${target.address().port}/mcp` });
    res.end();
  });
  redirect.listen(0, '127.0.0.1');
  await once(redirect, 'listening');
  try {
    assert.equal(await preload({ url: `http://127.0.0.1:${redirect.address().port}/mcp`, token: 'test-token', session: 's', query: 'a request' }), undefined);
    assert.equal(targetCalled, false);
  } finally { redirect.close(); target.close(); await Promise.all([once(redirect, 'close'), once(target, 'close')]); }
});

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, copyFile, writeFile, chmod, symlink, link, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';

async function fixture(fn) {
  const root = await mkdtemp(join(tmpdir(), 'comb-roam-stdio-'));
  const script = join(root, 'roam-stdio.mjs');
  const credential = join(root, 'thehivecomb-connection.json');
  await copyFile(new URL('./roam-stdio.mjs', import.meta.url), script);
  let server;
  try {
    server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}/mcp`;
    const put = async value => { await writeFile(credential, JSON.stringify(value), { mode: 0o600 }); await chmod(credential, 0o600); };
    await put({ url, token: 'test-secret' });
    await fn({ server, script, credential, root, url, put });
  } finally { if (server) { server.closeAllConnections(); server.close(); } await rm(root, { recursive: true, force: true }); }
}

async function client(script, lines) {
  const child = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', data => { out += data; });
  child.stderr.on('data', data => { err += data; });
  child.stdin.end(lines.map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n') + '\n');
  const [code] = await once(child, 'close');
  return { code, lines: out.trim() ? out.trim().split('\n').map(line => JSON.parse(line)) : [], err };
}

test('stdio preserves requests, notification order and exact JSON-RPC responses', async () => {
  await fixture(async ({ server, script }) => {
    const calls = [];
    server.on('request', async (request, response) => {
      let body = ''; for await (const chunk of request) body += chunk;
      const message = JSON.parse(body); calls.push(message.method);
      assert.equal(request.url, '/mcp'); assert.equal(request.headers.authorization, 'Bearer test-secret');
      if (!Object.hasOwn(message, 'id')) { response.writeHead(202); return response.end(); }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { method: message.method } }));
    });
    const input = [
      { jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'search', arguments: { query: 'example' } } },
      { jsonrpc: '2.0', id: 4, method: 'theangryskills/hint', params: { message: 'example', preload: 'only' } },
    ];
    const result = await client(script, input);
    assert.equal(result.code, 0); assert.equal(result.err, '');
    assert.deepEqual(calls, input.map(x => x.method));
    assert.deepEqual(result.lines.map(x => x.id), ['init', 2, 3, 4]);
    assert.deepEqual(result.lines.map(x => x.result.method), ['initialize', 'tools/list', 'tools/call', 'theangryskills/hint']);
    assert.ok(!JSON.stringify(result).includes('test-secret'));
  });
});

test('credentials are private, owned regular files and targets are loopback only', async () => {
  await fixture(async ({ server, script, credential, root, put, url }) => {
    let calls = 0; server.on('request', (_req, res) => { calls++; res.writeHead(500); res.end(); });
    const request = [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }];
    await chmod(credential, 0o644);
    assert.equal((await client(script, request)).lines[0].error.code, -32000);
    await put({ url: 'http://example.com:1234/mcp', token: 'test-secret' });
    assert.equal((await client(script, request)).lines[0].error.code, -32000);
    await put({ url, token: 'test-secret' });
    await link(credential, join(root, 'hardlink'));
    assert.equal((await client(script, request)).lines[0].error.code, -32000);
    await rm(join(root, 'hardlink'));
    await rm(credential); await writeFile(join(root, 'other'), JSON.stringify({ url, token: 'test-secret' }), { mode: 0o600 });
    await symlink(join(root, 'other'), credential);
    assert.equal((await client(script, request)).lines[0].error.code, -32000);
    assert.equal(calls, 0);
  });
});

test('redirects, revoked tokens, mismatched response ids and invalid requests fail closed', async () => {
  await fixture(async ({ server, script }) => {
    let mode = 'redirect', calls = 0;
    server.on('request', async (req, res) => {
      for await (const _chunk of req) {}
      calls++;
      if (mode === 'redirect') { res.writeHead(302, { location: '/elsewhere' }); return res.end(); }
      if (mode === 'revoked') { res.writeHead(401); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 'wrong', result: {} }));
    });
    const request = [{ jsonrpc: '2.0', id: 'given', method: 'tools/list' }];
    for (mode of ['redirect', 'revoked', 'id']) {
      const result = await client(script, request);
      assert.equal(result.lines[0].id, 'given'); assert.equal(result.lines[0].error.code, -32000);
      assert.ok(!JSON.stringify(result).includes('test-secret'));
    }
    const invalid = await client(script, ['{', { jsonrpc: '2.0', id: 8, method: 'unsupported' }]);
    assert.deepEqual(invalid.lines.map(x => x.error.code), [-32700, -32601]);
    assert.equal(calls, 3);
  });
});

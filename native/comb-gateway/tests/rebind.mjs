import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { base, createFixture, rpc } from './fixture.mjs';

using f = createFixture();
const instance = await f.instance('beta');
const native = resolve(process.env.COMB_BINARY ?? 'out/comb-gateway');
const beta = process.env.COMB_BETA_BINARY;
const env = { PATH: process.env.PATH, HOME: f.home, TMPDIR: f.home, LANG: 'en_US.UTF-8' };
const children = new Set();
async function launch(file, prefix, port) {
  const child = spawn(
    file,
    [...prefix, 'v2', 'gateway', 'serve', '--gateway-dir', instance.dir, '--port', String(port), '--json'],
    { cwd: f.home, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  children.add(child);
  const done = once(child, 'close');
  let stderr = '';
  child.stderr.on('data', (b) => (stderr += b));
  const lines = createInterface({ input: child.stdout });
  const timer = setTimeout(() => child.kill('SIGKILL'), 12000);
  const first = await lines[Symbol.asyncIterator]().next();
  clearTimeout(timer);
  if (first.done) {
    const [code] = await done;
    children.delete(child);
    return { code, stderr };
  }
  const row = JSON.parse(first.value);
  if (!row.port) {
    const [code] = await done;
    children.delete(child);
    return { code, stderr, row };
  }
  return { child, done, port: row.port };
}
async function stop(server) {
  server.child.kill('SIGTERM');
  const timer = setTimeout(() => server.child.kill('SIGKILL'), 6000);
  try {
    const [code] = await server.done;
    children.delete(server.child);
    assert.equal(code, 0);
  } finally {
    clearTimeout(timer);
  }
}
try {
  const old = await launch(beta ?? process.execPath, beta ? [] : [join(base, 'dist/src/cli.js')], 0);
  assert(old.port, 'beta startup failed');
  const occupied = await launch(native, [], old.port);
  assert.equal(occupied.code, 1, 'second live listener must fail');
  console.log('PASS: live listener rejects second gateway');
  const agent = new http.Agent({ keepAlive: true });
  try {
    await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: old.port,
          path: '/mcp',
          method: 'POST',
          agent,
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer ' + f.credentials.openclaw.token,
          },
        },
        (res) => {
          assert.equal(res.statusCode, 200);
          res.resume();
          res.on('end', resolve);
        },
      );
      req.on('error', reject);
      req.end(JSON.stringify(rpc('ping')));
    });
    await stop(old);
    const next = await launch(native, [], old.port);
    assert.equal(next.port, old.port, `immediate restart failed: ${JSON.stringify(next)}`);
    console.log('PASS: immediate restart after beta connection shutdown');
    const duplicate = await launch(native, [], old.port);
    assert.equal(duplicate.code, 1, 'two native listeners must not share the port');
    console.log('PASS: live native listener rejects second native gateway');
    await stop(next);
  } finally {
    agent.destroy();
  }
} finally {
  for (const child of children) child.kill('SIGKILL');
}

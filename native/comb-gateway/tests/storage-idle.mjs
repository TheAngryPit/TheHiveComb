import assert from 'node:assert/strict';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createFixture, populate, tool } from './fixture.mjs';

using fixture = createFixture();
populate(fixture);
const app = await fixture.instance('blood');
const full = process.argv.includes('--full-interval');
const stream = process.argv.includes('--stream');
const load = () => app.request(tool('load', { name: 'issue-triage' }));
await app.start();
try { await load(); }
finally { await app.stop(); }
const db = new DatabaseSync(join(app.dir, 'usage.sqlite'));
const old = db.prepare("SELECT count(*) AS n FROM skill_use WHERE folder='expired'");
const add = db.prepare("INSERT INTO skill_use(at,host,folder,hash,op) VALUES(1,'codex','expired',?,'load')");
db.exec('BEGIN');
for (let i=0; i<4001; ++i) add.run('a'.repeat(32));
db.exec('COMMIT');
assert.equal(old.get().n, 4001);

async function streamDuringSweep() {
  const body = JSON.stringify(tool('load', {name: 'issue-triage'}));
  const padding = 240;
  const req = request(app.url(), {method: 'POST', agent: false, headers: {
    authorization: 'Bearer ' + fixture.credentials.openclaw.token,
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body) + padding,
  }});
  const response = new Promise((resolve, reject) => {
    req.on('error', reject);
    req.on('response', res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('error', reject);
      res.on('end', () => resolve({code: res.statusCode, text}));
    });
  });
  const start = performance.now();
  req.setNoDelay(true);
  req.flushHeaders();
  let elapsed, outstanding, gap = 0, last = start, sent = 0;
  try {
    while (sent < padding && performance.now() - start < 1500) {
      req.write(' ');
      sent++;
      await wait(5);
      const now = performance.now();
      gap = Math.max(gap, now - last);
      last = now;
      outstanding = old.get().n;
      if (outstanding === 0) break;
    }
  } finally {
    elapsed = Math.round(performance.now() - start);
    req.end(' '.repeat(padding - sent) + body);
    const {code, text} = await response;
    assert.equal(code, 200);
    assert.equal(JSON.parse(text).result.structuredContent.status, 'ok');
  }
  console.log('Streaming request returned HTTP 200 after', sent, 'writes, longest interval',
    Math.round(gap), 'ms, expired rows before body completion', outstanding);
  assert.equal(outstanding, 0, 'partial reads delayed the scheduled sweep');
  return elapsed;
}

async function waitForSweep(deadline, delay) {
  const started = performance.now();
  while (old.get().n !== 0) {
    assert(performance.now()-started < deadline, 'no idle sweep observed');
    await wait(delay);
  }
  return Math.round(performance.now()-started);
}

await app.start();
try {
  assert.equal((await load()).json.result.structuredContent.status,'ok');
  const elapsed = stream ? await streamDuringSweep() : await waitForSweep(5000, 5);
  console.log('4001 expired rows drained over three batches in', elapsed, 'ms after response');
  if (full) {
    add.run('b'.repeat(32));
    const idle = await waitForSweep(625000, 250);
    assert(idle>=590000, 'unexpected early sweep');
    console.log('next sweep without gateway requests after', idle, 'ms');
  }
  const all = db.prepare('SELECT count(*) AS n FROM skill_use');
  const expected = stream ? 3 : 2;
  for (let i=0; i<100 && all.get().n !== expected; ++i) await wait(5);
  assert.equal(all.get().n, expected);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
} finally {
  await app.stop();
  db.close();
}

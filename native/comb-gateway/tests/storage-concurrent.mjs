import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { createFixture, populate, tool } from './fixture.mjs';

async function run(legacy) {
  using fixture = createFixture();
  populate(fixture);
  const app = await fixture.instance('blood');
  const path = join(app.dir, 'usage.sqlite');
  let before;
  if (legacy) {
    await app.start();
    try { await app.request(tool('load', { name: 'issue-triage' })); }
    finally { await app.stop(); }
    const db = new DatabaseSync(path);
    before = db.prepare('SELECT at,host,folder,hash,op FROM skill_use').get();
    db.exec(`DROP TABLE skill_activation; DROP TABLE run_finished; DROP TABLE hint_decision; DROP TABLE skill_change;
      DROP INDEX skill_use_harness; ALTER TABLE skill_use DROP COLUMN harness; ALTER TABLE skill_use DROP COLUMN agent;
      PRAGMA user_version=1`);
    db.close();
  }
  const children = [];
  async function start() {
    const child = spawn(resolve(process.env.COMB_BINARY ?? 'out/comb-gateway'),
      ['v2', 'gateway', 'serve', '--gateway-dir', app.dir, '--port', '0', '--json'],
      { cwd: fixture.home, env: { PATH: '/nonexistent', HOME: fixture.home, TMPDIR: fixture.home }, stdio: ['ignore', 'pipe', 'pipe'] });
    const exit = once(child, 'close');
    children.push({ child, exit });
    const lines = createInterface({ input: child.stdout });
    const first = await lines[Symbol.asyncIterator]().next();
    assert(!first.done, 'gateway failed to start');
    return JSON.parse(first.value).port;
  }
  try {
    const ports = await Promise.all(Array.from({ length: 4 }, start));
    const replies = await Promise.all(ports.map(async (port, index) => {
      const request = tool('load', { name: 'issue-triage' }, { _meta: { session_id: `concurrent-${index}`, run: `concurrent-${index}`, tool_call_id: `call-${index}` } });
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${fixture.credentials.openclaw.token}` },
        body: JSON.stringify(request), signal: AbortSignal.timeout(10000),
      });
      return response.json();
    }));
    for (const response of replies) assert.equal(response.result.structuredContent.status, 'ok');
  } finally {
    for (const { child } of children) child.kill('SIGTERM');
    for (const { exit } of children) assert.equal((await exit)[0], 0);
  }
  const result = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(result.prepare('PRAGMA user_version').get().user_version, 8);
    assert.equal(result.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    if (legacy) assert.deepEqual(result.prepare('SELECT at,host,folder,hash,op FROM skill_use ORDER BY rowid LIMIT 1').get(), before);
    assert.equal(result.prepare('SELECT count(*) n FROM skill_use').get().n, legacy ? 5 : 4);
    assert.equal(result.prepare('SELECT count(DISTINCT session_id) n FROM skill_activation').get().n, 4);
    assert.equal(result.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { result.close(); }
}
await run(false);
await run(true);
console.log('four gateway processes created a fresh DB and upgraded v1, keeping every receipt in both races');

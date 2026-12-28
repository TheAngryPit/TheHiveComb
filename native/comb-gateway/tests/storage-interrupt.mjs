import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { createFixture, populate, tool } from './fixture.mjs';

async function interrupt(during) {
  using fixture = createFixture();
  populate(fixture);
  const app = await fixture.instance('blood');
  await app.start();
  try { await app.request(tool('load', { name: 'issue-triage' })); }
  finally { await app.stop(); }
  const file = join(app.dir, 'usage.sqlite');
  let db = new DatabaseSync(file);
  db.exec(`DROP TABLE skill_activation; DROP TABLE run_finished; DROP TABLE hint_decision; DROP TABLE skill_change;
    DROP INDEX skill_use_harness; ALTER TABLE skill_use DROP COLUMN harness; ALTER TABLE skill_use DROP COLUMN agent;
    PRAGMA user_version=1`);
  const snapshot = () => JSON.stringify({
    schema: db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all(),
    version: db.prepare('PRAGMA user_version').get(),
    rows: db.prepare('SELECT * FROM skill_use').all(),
  });
  const before = snapshot();
  if (during) {
    assert.equal(db.prepare('PRAGMA journal_mode=DELETE').get().journal_mode, 'delete');
    db.exec('BEGIN');
    assert.equal(snapshot(), before);
  } else {
    db.exec('BEGIN IMMEDIATE');
  }
  const child = spawn(resolve(process.env.COMB_BINARY ?? 'out/comb-gateway'),
    ['v2', 'gateway', 'serve', '--gateway-dir', app.dir, '--port', '0', '--json'],
    { cwd: fixture.home, env: { PATH: '/nonexistent', HOME: fixture.home, TMPDIR: fixture.home }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exit = once(child, 'close');
  try {
    const lines = createInterface({ input: child.stdout });
    const first = await lines[Symbol.asyncIterator]().next();
    assert(!first.done);
    const port = JSON.parse(first.value).port;
    const request = fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${fixture.credentials.openclaw.token}` },
      body: JSON.stringify(tool('load', { name: 'issue-triage' })), signal: AbortSignal.timeout(3000),
    }).catch(() => null);
    if (during) {
      const deadline = performance.now() + 2000;
      while ((statSync(file + '-journal', { throwIfNoEntry: false })?.size ?? 0) <= 512) {
        assert(performance.now() < deadline, 'did not observe rollback journal pages');
        await wait(1);
      }
    } else {
      await wait(10);
    }
    child.kill('SIGKILL');
    assert.equal((await exit)[1], 'SIGKILL');
    await request;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exit;
    db.exec('ROLLBACK');
  }
  db.close();
  db = new DatabaseSync(file);
  assert.equal(snapshot(), before, 'interrupted gateway changed the locked legacy DB');
  db.close();
  await app.start();
  try { assert.equal((await app.request(tool('load', { name: 'issue-triage' }))).json.result.structuredContent.status, 'ok'); }
  finally { await app.stop(); }
  const read = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(read.prepare('PRAGMA user_version').get().user_version, 8);
    assert.equal(read.prepare('SELECT count(*) n FROM skill_use').get().n, 2);
    assert.equal(read.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { read.close(); }
}
await interrupt(false);
await interrupt(true);
console.log('interruption before migration and after rollback-journal writes preserved the original DB, restart migrated both');

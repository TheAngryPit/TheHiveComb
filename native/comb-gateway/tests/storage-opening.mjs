import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { createFixture, populate, tool } from './fixture.mjs';

using fixture = createFixture();
populate(fixture);
const app = await fixture.instance('blood');
const file = join(app.dir, 'usage.sqlite');

async function load(id) {
  const request = tool('load', { name: 'issue-triage' }, {
    _meta: { session_id: id, run: id, tool_call_id: id }
  });
  const reply = await app.request(request);
  assert.equal(reply.json.result.structuredContent.status, 'ok');
}

await app.start();
try {
  assert(!existsSync(file), 'startup must not create or alter the journal');
  await load('legacy');
} finally { await app.stop(); }

const db = new DatabaseSync(file);
try {
  const old = db.prepare('SELECT at,host,folder,hash,op FROM skill_use').get();
  db.exec(`DROP TABLE skill_activation; DROP TABLE run_finished;
    DROP TABLE hint_decision; DROP TABLE skill_change;
    DROP INDEX skill_use_harness; ALTER TABLE skill_use DROP COLUMN harness;
    ALTER TABLE skill_use DROP COLUMN agent; PRAGMA user_version=1`);
  db.exec('BEGIN IMMEDIATE');
  await app.start();
  try {
    try {
      await load('during-open');
      await sleep(120);
      assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
    } finally { db.exec('ROLLBACK'); }
  } finally { await app.stop(); }

  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 8, 'initial lock prevented the upgrade');
  assert.deepEqual(db.prepare('SELECT at,host,folder,hash,op FROM skill_use ORDER BY rowid LIMIT 1').get(), old);
  assert.equal(db.prepare('SELECT count(*) n FROM skill_use').get().n, 2);
  assert.deepEqual(db.prepare('SELECT session_id,delivered FROM skill_activation').all().map(row => ({ ...row })), [
    { session_id: 'during-open', delivered: 1 }
  ]);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
} finally { db.close(); }
console.log('lazy opening, delayed migration and shutdown preserved the first activation and its paired use exactly once');

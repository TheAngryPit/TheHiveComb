import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createFixture, populate, rpc, tool } from './fixture.mjs';

using fixture = createFixture();
populate(fixture);
const app = await fixture.instance('blood');
const file = join(app.dir, 'usage.sqlite');

async function load(id) {
  const request = tool('load', { name: 'issue-triage' }, {
    _meta: { session_id: id, run: id, tool_call_id: id }
  });
  assert.equal((await app.request(request)).json.result.structuredContent.status, 'ok');
}
async function until(test) {
  const deadline = performance.now() + 3000;
  while (!test()) {
    assert(performance.now() < deadline, 'waiting journal did not persist before shutdown');
    await sleep(20);
  }
}
await app.start();
try { await load('seed'); } finally { await app.stop(); }

const db = new DatabaseSync(file);
try {
  function count(table) { return db.prepare('SELECT count(*) n FROM ' + table).get().n; }
  function sessions() {
    return db.prepare('SELECT session_id FROM skill_activation ORDER BY rowid').all().map(row => row.session_id);
  }
  db.exec('BEGIN IMMEDIATE');
  await app.start({ THEHIVECOMB_DECISION_RECEIPTS: '1' });
  try {
    try {
      await load('first');
      await sleep(120);
      await load('first');
      await app.request(rpc('theangryskills/hint_record', {
        skill:'issue-triage',action:'hint',rubric_version:'synthetic',signals:{ extra:'x'.repeat(9000) }
      }));
      await app.request(rpc('theangryskills/skill_changed', {
        name:'factura',action:'updated',source:'clawhub',agents:['aa','invalid!'],version:'a'.repeat(65)
      }));
      await app.request(rpc('theangryskills/run_finished',{run:'first'}));
      assert.deepEqual(sessions(), ['seed']);
    } finally { db.exec('ROLLBACK'); }
    await until(() => count('run_finished') === 1);
    assert.deepEqual(sessions(), ['seed','first']);
    assert.equal(count('skill_use'), 2);
    assert.equal(count('decision_measurement'), 1);
    assert.equal(db.prepare('SELECT signals FROM hint_decision').get().signals, null);
    assert.deepEqual({ ...db.prepare('SELECT agents,version FROM skill_change').get() }, { agents:'["aa"]', version:null });
    db.exec('BEGIN IMMEDIATE');
    try {
      await load('blocked-on-warm-store');
      await sleep(160);
    } finally { db.exec('ROLLBACK'); }
    await sleep(120);
  } finally { await app.stop(); }
  assert.deepEqual(sessions(), ['seed','first'], 'a failed warm write was replayed');
  for (const delay of [0, 150]) {
    db.exec('BEGIN IMMEDIATE');
    await app.start();
    try {
      try {
        const init = await app.request(rpc('initialize', {protocolVersion:'2025-06-18'}));
        assert(init.json.result?.serverInfo, 'client failed to initialize');
        if (delay) await sleep(delay);
        await load('after-initialize-' + delay);
        await sleep(120);
      } finally { db.exec('ROLLBACK'); }
    } finally { await app.stop(); }
    assert(sessions().includes('after-initialize-' + delay), 'initialization lost the first write after ' + delay + ' ms');
  }
  const beforeBlock = ['seed','first','after-initialize-0','after-initialize-150'];
  assert.deepEqual(sessions(), beforeBlock);
  db.exec('BEGIN IMMEDIATE');
  try {
    await app.start();
    try { await load('locked-through-shutdown'); } finally { await app.stop(); }
  } finally { db.exec('ROLLBACK'); }
  assert.deepEqual(sessions(), beforeBlock, 'a timed-out receipt was replayed');

  // Change the version behind a pending first write. The lock protects the second check.
  db.exec('BEGIN IMMEDIATE');
  await app.start();
  try {
    await load('schema-race');
    await sleep(120);
    db.exec('PRAGMA user_version=11; COMMIT');
  } finally { await app.stop(); }
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 11);
  assert.deepEqual(sessions(), beforeBlock, 'a retry wrote to a future store');
  assert.equal(count('skill_use'), 4);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
} finally { db.close(); }
console.log('the first write drained before shutdown, with idempotent usage, limited metadata, bounded shutdown, no warm replay and no future-version write');

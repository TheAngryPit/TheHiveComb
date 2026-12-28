import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync } from 'node:fs';
import { join } from 'node:path';
import { createFixture, populate, tool } from './fixture.mjs';

using fixture = createFixture();
populate(fixture);

async function load(app) {
  const response = await app.request(tool('load', { name: 'issue-triage' }));
  assert.equal(response.json.result.structuredContent.status, 'ok');
}
async function withGateway(app, run) {
  await app.start();
  try { await run(); } finally { await app.stop(); }
}
function open(app, options = {}) {
  return new DatabaseSync(join(app.dir, 'usage.sqlite'), options);
}
function oldRows(db) {
  return db.prepare('SELECT at,host,folder,hash,op FROM skill_use ORDER BY rowid').all();
}
function downgrade(db, version) {
  if (version <= 6) {
    db.exec(`DROP TABLE skill_activation; DROP TABLE run_finished;
      DROP INDEX skill_use_harness; ALTER TABLE skill_use DROP COLUMN harness;
      ALTER TABLE skill_use DROP COLUMN agent`);
    if (version < 3) db.exec('DROP TABLE hint_decision');
    else db.exec(`ALTER TABLE hint_decision DROP COLUMN agent;
      ALTER TABLE hint_decision DROP COLUMN trigger;
      ALTER TABLE hint_decision DROP COLUMN session_id;
      ALTER TABLE hint_decision DROP COLUMN skill_revision;
      ALTER TABLE hint_decision DROP COLUMN recipient_hash`);
    if (version < 4) db.exec('DROP TABLE skill_change');
  } else {
    db.exec(`ALTER TABLE hint_decision DROP COLUMN session_id;
      ALTER TABLE hint_decision DROP COLUMN skill_revision;
      ALTER TABLE hint_decision DROP COLUMN recipient_hash;
      ALTER TABLE skill_activation DROP COLUMN recipient_hash`);
    if (version === 7) db.exec(`DROP INDEX skill_activation_receipt;
      ALTER TABLE skill_activation DROP COLUMN session_id;
      ALTER TABLE skill_activation DROP COLUMN revision_status`);
  }
  db.exec(`PRAGMA user_version=${version}`);
}
async function testVersion(version) {
  const app = await fixture.instance('blood', `version-${version}`);
  let previous = [];
  let receipt = null;
  if (version === 0) {
    open(app).close();
    chmodSync(join(app.dir,'usage.sqlite'), 0o600);
  } else {
    await withGateway(app, () => load(app));
    const db = open(app);
    previous = oldRows(db);
    if (version === 7) receipt = db.prepare(`SELECT id,at,host,harness,agent,run_id,skill_id,
      skill_revision,activation_id,activation_source,tool_call_id,delivered FROM skill_activation`).get();
    downgrade(db, version);
    db.close();
  }
  await withGateway(app, () => load(app));
  const db = open(app, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 8);
    const rows = oldRows(db);
    assert.deepEqual(rows.slice(0, previous.length), previous, `version ${version} preserved values`);
    assert.equal(rows.length, previous.length + 1, `version ${version} accepted new row`);
    if (receipt) {
      const restored = db.prepare(`SELECT id,at,host,harness,agent,run_id,skill_id,
        skill_revision,activation_id,activation_source,tool_call_id,delivered FROM skill_activation WHERE id=?`).get(receipt.id);
      assert.deepEqual(restored, receipt, 'v7 receipt values survived');
      assert.deepEqual({ ...db.prepare('SELECT session_id,revision_status,recipient_hash FROM skill_activation WHERE id=?').get(receipt.id) },
        { session_id: null, revision_status: 'unknown', recipient_hash: null });
    }
  } finally { db.close(); }
  console.log('migrated version', version);
}
async function testVersion9() {
  const app = await fixture.instance('blood', 'version-9');
  await withGateway(app, () => load(app));
  const db = open(app);
  const before = oldRows(db);
  db.exec(`PRAGMA user_version=9; CREATE TABLE decision_measurement (at INTEGER NOT NULL, host TEXT NOT NULL, origin TEXT NOT NULL,
    stage TEXT NOT NULL, outcome TEXT NOT NULL, calls INTEGER, attempts INTEGER, failed INTEGER, input INTEGER,
    output INTEGER, cached INTEGER, suppressed INTEGER, scored INTEGER, timed_out INTEGER, known_input INTEGER,
    input_responses INTEGER, known_output INTEGER, output_responses INTEGER);
    CREATE INDEX decision_at ON decision_measurement(at)`);
  db.prepare("INSERT INTO decision_measurement(at,host,origin,stage,outcome,calls) VALUES (?, 'codex','work','native','quiet',3)").run(Date.now());
  const measurement = db.prepare('SELECT * FROM decision_measurement').get();
  db.close();
  await withGateway(app, () => load(app));
  const read = open(app, { readOnly: true });
  try {
    const rows = oldRows(read);
    console.log('v9 retained usage rows:', rows.length);
    assert.equal(rows.length, 2, 'v9 store must accept the second load');
    assert.deepEqual(rows.slice(0, 1), before);
    assert.equal(read.prepare('PRAGMA user_version').get().user_version, 9);
    assert.deepEqual(read.prepare('SELECT * FROM decision_measurement').get(), measurement);
  } finally { read.close(); }
}
async function testRetention() {
  const app = await fixture.instance('blood', 'retention');
  await withGateway(app, () => load(app));
  const db = open(app);
  const cutoff = Date.now() - 180 * 86400000;
  db.exec(`CREATE TABLE decision_measurement (at INTEGER NOT NULL, host TEXT NOT NULL, origin TEXT NOT NULL,
    stage TEXT NOT NULL, outcome TEXT NOT NULL, calls INTEGER, attempts INTEGER, failed INTEGER, input INTEGER,
    output INTEGER, cached INTEGER, suppressed INTEGER, scored INTEGER, timed_out INTEGER, known_input INTEGER,
    input_responses INTEGER, known_output INTEGER, output_responses INTEGER);
    CREATE INDEX decision_at ON decision_measurement(at); BEGIN`);
  const insert = db.prepare("INSERT INTO skill_use(at,host,folder,hash,op) VALUES(?, 'codex','old',?,'load')");
  for (let i = 0; i < 2001; i++) insert.run(cutoff - 60000, '0'.repeat(32));
  insert.run(cutoff + 60000, '0'.repeat(32));
  db.prepare("INSERT INTO decision_measurement(at,host,origin,stage,outcome) VALUES(?, 'codex','unknown','native','quiet')").run(cutoff - 60000);
  db.exec('COMMIT');
  db.close();
  await withGateway(app, async () => {
    await load(app);
    await new Promise(resolve => setTimeout(resolve, 1300));
  });
  const read = open(app, { readOnly: true });
  try {
    assert.equal(read.prepare("SELECT count(*) n FROM skill_use WHERE folder='old'").get().n, 1);
    assert.equal(read.prepare('SELECT count(*) n FROM skill_use').get().n, 3);
    assert.equal(read.prepare('SELECT count(*) n FROM decision_measurement').get().n, 0);
  } finally { read.close(); }
  console.log('idle retention drained multiple batches, included measurements and preserved recent boundary rows');
}
async function testRefusal(mode) {
  const app = await fixture.instance('blood', `bad-${mode}`);
  await withGateway(app, () => load(app));
  let db = open(app);
  if (mode === 'future') db.exec('PRAGMA user_version=10');
  if (mode === 'malformed-v9') db.exec('PRAGMA user_version=9; CREATE TABLE decision_measurement (at TEXT)');
  if (mode === 'rollback') db.exec('PRAGMA user_version=1; ALTER TABLE skill_use ADD COLUMN unexpected TEXT');
  const snapshot = () => JSON.stringify({
    schema: db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all(),
    version: db.prepare('PRAGMA user_version').get(),
    rows: db.prepare('SELECT * FROM skill_use').all(),
  });
  const before = snapshot();
  db.close();
  await withGateway(app, () => load(app));
  db = open(app, { readOnly: true });
  try { assert.equal(snapshot(), before, `${mode} must leave schema and data untouched`); }
  finally { db.close(); }
  console.log(mode, 'refused without mutation');
}

await testVersion9();
for (let version = 0; version <= 8; version++) await testVersion(version);
await testRetention();
for (const mode of ['future', 'malformed-v9', 'rollback']) await testRefusal(mode);

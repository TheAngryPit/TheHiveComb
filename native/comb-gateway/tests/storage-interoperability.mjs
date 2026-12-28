import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { base, createFixture, populate, tool } from './fixture.mjs';

const { UsageStore } = await import(pathToFileURL(join(base, 'dist/src/gateway/usage.js')));
using fixture = createFixture();
populate(fixture);

async function nativeLoad(app) {
  await app.start();
  try {
    const response = await app.request(tool('load', { name: 'issue-triage' }));
    assert.equal(response.json.result.structuredContent.status, 'ok');
  } finally { await app.stop(); }
}
function db(app, options = {}) { return new DatabaseSync(join(app.dir, 'usage.sqlite'), options); }
function usage(label) { return { host: 'codex', folder: label, hash: 'a'.repeat(32), op: 'load' }; }
function rows(app) {
  const d = db(app, { readOnly: true });
  try { return d.prepare('SELECT at,host,folder,hash,op FROM skill_use ORDER BY rowid').all(); }
  finally { d.close(); }
}
async function referenceRecord(app, label) {
  const store = await UsageStore.openWritable(app.dir);
  try { store.record(usage(label)); } finally { store.close(); }
}
function snapshot(d) {
  return JSON.stringify({
    schema: d.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY type,name').all(),
    version: d.prepare('PRAGMA user_version').get(),
    use: d.prepare('SELECT * FROM skill_use ORDER BY rowid').all(),
    user: d.prepare('SELECT * FROM manual_work').all(),
  });
}
async function ordinary(version) {
  const app = await fixture.instance('blood', `interop-${version}`);
  await referenceRecord(app, 'node-before');
  if (version === 9) {
    const store = await UsageStore.openWritable(app.dir);
    try {
      store.measureDecision({ host: 'codex', stage: 'native', outcome: 'quiet', logicalCalls: 7,
        attempts: 7, failed: 0, inputTokens: 10, outputTokens: 5, cached: false, suppressed: false,
        scored: false, timedOut: false, observed: { input: 10, inputResponses: 1, output: 5, outputResponses: 1 } }, 'work', Date.now());
    } finally { store.close(); }
  }
  const d = db(app);
  d.exec(`CREATE TABLE manual_work(value TEXT); INSERT INTO manual_work VALUES ('kept'); PRAGMA user_version=${version}`);
  const measurement = version === 9 ? d.prepare('SELECT * FROM decision_measurement').get() : null;
  if (version === 9) assert.equal(measurement.calls, 7, 'reference measurement recorded');
  d.close();
  const before = rows(app);
  await nativeLoad(app);
  const native = rows(app);
  assert.deepEqual(native.slice(0, 1), before);
  assert.deepEqual(native.map(row => row.folder), ['node-before', 'issue-triage']);
  await referenceRecord(app, 'node-after');
  const final = rows(app);
  assert.deepEqual(final.slice(0, 2), native);
  assert.deepEqual(final.map(row => row.folder), ['node-before', 'issue-triage', 'node-after']);
  const read = db(app, { readOnly: true });
  try {
    assert.equal(read.prepare('PRAGMA user_version').get().user_version, version);
    assert.equal(read.prepare('SELECT value FROM manual_work').get().value, 'kept');
    if (measurement) assert.deepEqual(read.prepare('SELECT * FROM decision_measurement').get(), measurement);
    assert.equal(read.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { read.close(); }
  console.log(`v${version}: Node -> native HTTP -> Node preserved all rows and user table`);
}
async function repair() {
  const app = await fixture.instance('blood', 'repair');
  await referenceRecord(app, 'before-repair');
  let d = db(app);
  d.exec("CREATE TABLE manual_work(value TEXT); INSERT INTO manual_work VALUES ('kept'); ALTER TABLE hint_decision DROP COLUMN session_id; ALTER TABLE skill_activation RENAME TO saved_activation");
  const before = snapshot(d); d.close();
  await nativeLoad(app);
  d = db(app); assert.equal(snapshot(d), before, 'failed migration must roll back');
  d.exec('ALTER TABLE saved_activation RENAME TO skill_activation'); d.close();
  await nativeLoad(app);
  await referenceRecord(app, 'after-repair');
  d = db(app, { readOnly: true });
  try {
    assert.equal(d.prepare("SELECT count(*) n FROM pragma_table_info('hint_decision') WHERE name='session_id'").get().n, 1);
    assert.deepEqual(rows(app).map(row => row.folder), ['before-repair', 'issue-triage', 'after-repair']);
    assert.equal(d.prepare('SELECT value FROM manual_work').get().value, 'kept');
  } finally { d.close(); }
  console.log('v8: missing activation table rolled back; restored table migrated and both writers resumed');
}
async function malformed9() {
  const app = await fixture.instance('blood', 'malformed-9');
  await referenceRecord(app, 'before-v9');
  let d = db(app);
  d.exec("CREATE TABLE manual_work(value TEXT); INSERT INTO manual_work VALUES ('kept'); PRAGMA user_version=9; ALTER TABLE hint_decision DROP COLUMN skill_revision");
  const before = snapshot(d); d.close();
  await nativeLoad(app);
  d = db(app); assert.equal(snapshot(d), before, 'malformed v9 must be refused without mutation');
  d.exec('ALTER TABLE hint_decision ADD COLUMN skill_revision TEXT'); d.close();
  await nativeLoad(app);
  await referenceRecord(app, 'after-v9');
  d = db(app, { readOnly: true });
  try {
    assert.equal(d.prepare('PRAGMA user_version').get().user_version, 9);
    assert.deepEqual(rows(app).map(row => row.folder), ['before-v9', 'issue-triage', 'after-v9']);
    assert.equal(d.prepare('SELECT value FROM manual_work').get().value, 'kept');
  } finally { d.close(); }
  console.log('v9: missing attribution refused unchanged; restored column enabled both writers');
}
await ordinary(8);
await ordinary(9);
await repair();
await malformed9();

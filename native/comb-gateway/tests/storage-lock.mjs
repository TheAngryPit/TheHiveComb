import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { createFixture, populate, modern, tool } from './fixture.mjs';

using fixture = createFixture();
populate(fixture);
const app = await fixture.instance('blood');
await app.start();
try {
  await app.request(tool('load', { name: 'issue-triage' }));
} finally {
  await app.stop();
}
const db = new DatabaseSync(join(app.dir, 'usage.sqlite'));
db.prepare('INSERT INTO skill_use VALUES (?, ?, ?, ?, ?, ?, ?)').run(
  Date.now(), 'openclaw', 'factura', '0'.repeat(32), 'load', fixture.credentials.openclaw.id, null,
);
async function listed() {
  const response = await app.request(modern('skills/list'));
  return response.json.result.skills.map(skill => skill.frontmatter.name);
}
await app.start();
let expected;
try {
  expected = await listed();
} finally {
  await app.stop();
}
assert.equal(expected[0], 'factura');
db.exec('BEGIN IMMEDIATE');
try {
  await app.start();
  try {
    assert.deepEqual(await listed(), expected, 'ranking must read while a writer holds the lock');
  } finally {
    await app.stop();
  }
} finally {
  db.exec('ROLLBACK');
  db.close();
}
console.log('ranked reads remain available during an existing writer lock');

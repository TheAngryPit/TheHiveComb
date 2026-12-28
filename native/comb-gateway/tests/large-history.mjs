import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tool } from './fixture.mjs';

export async function seedLargeHistory(app) {
  await app.start();
  try { await app.request(tool('load', { name: 'issue-triage' })); }
  finally { await app.stop(); }
  const db = new DatabaseSync(join(app.dir, 'usage.sqlite'));
  db.exec('DELETE FROM skill_use');
  const now = Date.now();
  db.exec('BEGIN');
  db.prepare(`WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<1000002)
    INSERT INTO skill_use(at,host,folder,hash,op)
    SELECT ?+i,'codex',printf('row-%07d',i),'00000000000000000000000000000000','load' FROM n`).run(now);
  db.exec('COMMIT');
  assert.equal(db.prepare('SELECT count(*) n FROM skill_use').get().n, 1000003);
  return {db,now};
}

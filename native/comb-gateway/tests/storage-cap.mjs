import assert from 'node:assert/strict';
import {createFixture, populate, rpc} from './fixture.mjs';
import {seedLargeHistory} from './large-history.mjs';

using fixture = createFixture();
populate(fixture);
const app = await fixture.instance('blood');
const {db,now}=await seedLargeHistory(app);
await app.start();
try {
  const reply=await app.request(rpc('theangryskills/run_finished',{run:'retention-cap'}));
  assert.equal(reply.json.result.status,'ok');
  const deadline = Date.now() + 15000;
  while (db.prepare('SELECT count(*) n FROM skill_use').get().n !== 1000000) {
    assert(Date.now() < deadline, 'row-cap maintenance timed out');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
} finally { await app.stop(); }
try {
  assert.equal(db.prepare("SELECT count(*) n FROM run_finished WHERE run_id='retention-cap'").get().n,1);
  assert.equal(db.prepare('SELECT min(at) n FROM skill_use').get().n, now + 3);
  assert.equal(db.prepare('SELECT max(at) n FROM skill_use').get().n, now + 1000002);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
} finally { db.close(); }
console.log('row cap removed exactly the three oldest of 1000003 rows');

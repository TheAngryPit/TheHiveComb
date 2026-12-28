import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { join } from 'node:path';
import { createFixture, populate, modern, rpc, tool } from './fixture.mjs';

using fixture = createFixture();
populate(fixture);
fixture.add('zulu','A valid catalog entry.','Apply the fixture.');
const app = await fixture.instance('blood');
await app.start();
try {
  await app.request(tool('load', { name:'issue-triage' }));
} finally { await app.stop(); }

const db = new DatabaseSync(join(app.dir, 'usage.sqlite'));
try {
  db.exec('PRAGMA busy_timeout=3000');
  db.exec('DELETE FROM skill_use');
  db.prepare(`WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<9999)
    INSERT INTO skill_use(at,host,folder,hash,op)
    SELECT ?+i,'codex','factura','synthetic','read_resource' FROM n`).run(Date.now());
  for (const size of [10000,10001]) {
    assert.equal(db.prepare('SELECT count(*) n FROM skill_use').get().n, size);
    await app.start();
    try {
      for (const [request,code] of [[rpc('skills/list'),200], [modern('initialize'),404]]) {
        const reply=await app.request(request);
        assert.equal(reply.code,code);
        assert.equal(reply.json.error?.code,-32601,request.method+' at '+size+' rows');
      }
      const listed=await app.request(modern('skills/list'));
      assert.equal(listed.json.result.skills[0].frontmatter.name, 'factura');
      db.prepare(`INSERT INTO skill_use(at,host,folder,hash,op)
        VALUES (?,'codex','factura','synthetic','read_resource')`).run(Date.now());
      assert.equal(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy,0,'idle ranking pinned the WAL');
      if (size===10001) {
        const other=await app.request(modern('skills/list'),{host:'hermes'});
        assert.equal(other.json.result.skills[0].frontmatter.name,'factura');
        await pause(150);
        const version=db.prepare('PRAGMA user_version').get().user_version;
        db.exec('PRAGMA user_version=11');
        try {
          const renewal=await app.request(rpc('initialize',{protocolVersion:'2025-06-18'}));
          assert.equal(renewal.code,200);
          assert(renewal.json.result.serverInfo);
        } finally { db.exec('PRAGMA user_version='+version); }
        for (const host of ['openclaw','hermes']) {
          db.prepare("INSERT INTO skill_use(at,host,folder,hash,op,harness) VALUES (?,?,'zulu','synthetic','read_resource',?)")
            .run(Date.now(),host,fixture.credentials[host].id);
        }
        const refreshed=await app.request(modern('skills/list'));
        assert.equal(refreshed.json.result.skills[0].frontmatter.name,'zulu','failed renewal reused the previous session ranking');
        const held=await app.request(modern('skills/list'),{host:'hermes'});
        assert.equal(held.json.result.skills[0].frontmatter.name,'factura','unrelated live session lost its snapshot');
      }
    } finally { await app.stop(); }
  }
} finally { db.close(); }
console.log('ranked and direct paths reject unsupported protocol methods and release the WAL reader, failed renewal invalidates only the affected session');

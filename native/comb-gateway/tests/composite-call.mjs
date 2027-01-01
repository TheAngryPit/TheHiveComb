import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createFixture, populate, rpc, tool } from './fixture.mjs';
using f = createFixture();
populate(f);
const app = await f.instance('blood');
await app.start();
try {
  for (const host of ['openclaw','codex']) {
    for (const id of ['call_read|fc_1','call_read|fc_1','call_read|fc_2','a'.repeat(126)+'|b','call_read||fc_2','|start','end|','a|b|c','a|/b','a'.repeat(128)+'|b']) {
      const meta={session_id:'s',run:'r',tool_call_id:id};
      for (const message of [rpc('theangryskills/skill_read',{name:'issue-triage',...meta}),tool('load',{name:'issue-triage'},{_meta:meta})]) {
        const result=await app.request(message,{host});
        assert.equal(result.code,200);
        assert.equal(result.json.error,undefined);
      }
    }
  }
  await delay(250);
} finally { await app.stop(); }
const rows=app.db(db=>db.prepare('SELECT host,activation_source,tool_call_id FROM skill_activation ORDER BY rowid').all());
for(const source of ['native_read','vault_load']) {
  assert.deepEqual(rows.filter(x=>x.host==='openclaw'&&x.activation_source===source).map(x=>x.tool_call_id),['call_read|fc_1','call_read|fc_2','a'.repeat(126)+'|b',null,null,null,null,null,null]);
  assert.deepEqual(rows.filter(x=>x.host==='codex'&&x.activation_source===source).map(x=>x.tool_call_id),Array(10).fill(null));
}
console.log('OpenClaw composite IDs deduplicate on both paths; invalid and other-host IDs stay uncorrelated');

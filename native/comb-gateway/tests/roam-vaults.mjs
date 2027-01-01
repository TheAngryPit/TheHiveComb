import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { base, createFixture } from './fixture.mjs';
import { scopedConnection } from '../../../integrations/pi/roam/binding.mjs';
import { createToolCaller } from '../../../integrations/pi/roam/tools.mjs';

using a = createFixture();
using b = createFixture();
const app = await a.instance('blood');
const sessions = ['cobalt','amber'];
const config = join(a.home,'.config','pi');
function grant(action,id) {
  const env = {PATH:process.env.PATH,HOME:a.home,COMB_BIN:join(base,'bin/thehivecomb'),
    COMB_PORT:String(app.port),COMB_GATEWAY_DIR:app.dir,COMB_VAULT:join(a.home,id)};
  execFileSync(process.execPath,[join(base,'integrations/pi/roam-vault.mjs'),action,id],{env});
}
function reader(id) {
  return createToolCaller(()=>({session:id,main:'1'}),(scope,api)=>scopedConnection(scope,api,config));
}
const load = id => reader(id)('load',{name:'support-triage'},{conversationId:1});
for (const [id,fixture] of [['cobalt',a],['amber',b]]) {
  fixture.add('support-triage','Prioritize customer support tickets.', 'Routing code '+id);
  renameSync(fixture.vault,join(a.home,id));
}
await app.start();
try {
  for (const id of sessions) {
    grant('grant',id);
    const search = await reader(id)('search',{query:'support'},{conversationId:1});
    assert.match(JSON.stringify(search),/support-triage/);
    const result = JSON.stringify(await load(id));
    assert.ok(result.includes('Routing code '+id));
    assert.ok(!result.includes('Routing code '+(id==='amber'?'cobalt':'amber')));
  }
  grant('revoke','cobalt');
  await assert.rejects(load('cobalt'),/unavailable/);
  assert.match(JSON.stringify(await load('amber')),/Routing code amber/);
  grant('revoke','amber');
  console.log('Pi Roam native tools keep same-name skills separate after revocation');
} finally { await app.stop(); }

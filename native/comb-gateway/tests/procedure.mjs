import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { fixtureAnswer } from './answers.mjs';
import { createFixture, rpc, view } from './fixture.mjs';

using f = createFixture();
const issue = f.add('issue-triage', 'Review support tickets and prioritize bugs.',
  'Respect approval.\n1. Confirm urgency.\n2. Ask the owner.\n## Limits\nDo not send.\nUse the exact action in step 2 for the handoff.');
f.add('writing', 'Edit essays.', 'Check spelling.');
const provider = createServer(async (req, res) => {
  let payload = '';
  for await (const chunk of req) payload += chunk;
  res.writeHead(200, {'content-type':'application/json'});
  res.end(JSON.stringify(fixtureAnswer(JSON.parse(payload), {skill:'issue-triage'})));
});
provider.listen(0, '127.0.0.1');
await once(provider, 'listening');
const app = await f.instance('blood');
const key = join(app.dir, 'provider.key');
const path = join(issue.dir, 'SKILL.md');
writeFileSync(key, 'synthetic-key-for-loopback-only\n', {mode:0o600});
writeFileSync(join(app.dir,'preload.json'), JSON.stringify({provider:'typesafe',key_file:key,
  model:'jev-1.0.0',base_url:'http://127.0.0.1:'+provider.address().port,codex:true,compact:true,reuse:true}), {mode:0o600});
let turn = 0;
async function load(profile='gemma', structured=true) {
  const id = 'receipt'+ ++turn;
  const response = await app.request(rpc('theangryskills/hint', {
    message:'Please prioritize these support tickets.', preload:'only', selection_only:true,
    run:id, session_id:id, context_id:id, delegate_id:'worker',
    _meta:{[view]:{agent:'agent_a',model_invocable:true}},
    inline_preload:'comb-v1', delivery_profile:profile, json_only:structured
  }));
  assert.equal(response.code, 200);
  assert.equal(response.json.result?.inline?.name, 'issue-triage', response.json.result?.why);
  return response.json.result;
}
try {
  await app.start({COMB_MODEL_ADAPT:'0'});
  const disabled=await load();
  assert.equal(disabled.delivery_plan, undefined);
  assert.equal(disabled.inline.body,issue.body);
  await app.stop();
  await app.start({COMB_MODEL_ADAPT:'1'});
  const first = await load();
  assert.equal(first.delivery_plan?.compiled, true);
  assert.match(first.inline.body, /Respect approval\.[\s\S]*"2":"Ask the owner\."[\s\S]*Do not send\./);
  assert.match(first.inline.body, /\[Comb literal step reference\][\s\S]*step 2[\s\S]*"Ask the owner\."/);
  assert.equal(readFileSync(path,'utf8'),issue.body);
  for (const profile of ['luna','haiku']) {
    const result = await load(profile);
    assert.equal(result.delivery_plan?.compiled, true);
    assert.match(result.inline.body, /\[Comb literal step reference\][\s\S]*step 2[\s\S]*"Ask the owner\."/);
    assert.match(result.inline.body, /Respect approval\.[\s\S]*Do not send\./);
  }
  assert.equal((await load('gemma',false)).inline.body,issue.body);
  writeFileSync(path,issue.body.replace('Ask the owner.', 'Check with finance.'));
  const fresh = await load();
  assert.match(fresh.inline.body, /"2":"Check with finance\."/);
  assert.doesNotMatch(fresh.inline.body,/Ask the owner/);
  const ordinary = issue.body.replace('Ask the owner.', 'Check with finance.').replace('\nUse the exact action in step 2 for the handoff.', '');
  writeFileSync(path,ordinary);
  for (const profile of ['luna','haiku']) assert.equal((await load(profile)).inline.body,ordinary);
  writeFileSync(join(issue.dir,'notes.txt'),'companion');
  const withFile = await load();
  assert.equal(withFile.delivery_plan, undefined);
  assert.equal(withFile.inline.resources_total, 1);
  assert.equal(withFile.inline.body,readFileSync(path,'utf8'));
  console.log('Procedure projected, original intact, profile, format, revision and file fallback passed');
} finally { await app.stop(); provider.closeAllConnections(); provider.close(); }

import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { answerPreload } from '../src/gateway/preload.js';
import { privateKey } from './fixtures/system-one.js';
import { arithmeticOnly } from '../src/vault/skills.js';

test('a lexical miss does not cut multilingual alternatives off after three names', async (t) => {
  const prior = process.env.THEHIVECOMB_ROSETTA_FAST;
  const key = await privateKey();
  t.after(async () => {
    if (prior === undefined) delete process.env.THEHIVECOMB_ROSETTA_FAST;
    else process.env.THEHIVECOMB_ROSETTA_FAST = prior;
    await fs.rm(path.dirname(key), { recursive: true, force: true });
  });
  const skills = Array.from({ length: 270 }, (_, i) => ({ name: 'row-' + i, full: 'Plan an exhibit.' }));
  const rows = skills.map((row, i) => ({name:row.name, hits:2, rareHits:1, score:30 / (i + 2)}));
  const evidence: string[][] = [];
  const fetchImpl: typeof fetch = async (_, options) => {
    const req = JSON.parse(String(options?.body));
    const actual = Object.keys(req.state.skills);
    assert.deepEqual(Object.keys(req.questions.pick_a.criteria).sort(), [...actual].sort());
    assert.deepEqual(Object.keys(req.questions.pick_b.criteria).sort(), [...actual].sort());
    evidence.push(actual);
    return new Response('{}', {status:503});
  };
  const ask = (ranked: typeof rows) => answerPreload('Wer prüft die Maße vor der Ausstellung?', skills,
    () => assert.fail('an index cannot authorize a read'), {
      provider:'typesafe',model:'jev-latest',key_file:key,progressive:true,shortlist:true,
    }, { signal: AbortSignal.timeout(2000), rosetta: true, focus: rows.slice(0,3).map(row=>row.name), ranked, fetchImpl });
  delete process.env.THEHIVECOMB_ROSETTA_FAST;
  await ask(rows);
  assert.equal(evidence.at(-1)?.length, 3);
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  await ask([{ ...rows[0]!, name: 'forbidden' }, ...rows]);
  assert.ok(evidence.at(-1)?.includes('row-10'));
  assert.ok(!evidence.at(-1)?.includes('forbidden'));
  assert.ok(evidence.at(-1)!.length <= 32);
  await ask(rows.slice(0, 40).map(row => ({...row, hits:1, score:3})));
  assert.equal(evidence.at(-1)?.length, 40, 'do not slice a tied group');
  const dominant = rows.slice(0, 174).map((r, i) => ({...r, hits:4, rareHits:3, score:i < 4 ? 200 / (i + 1) : 1}));
  await ask(dominant);
  assert.deepEqual(evidence.at(-1), ['row-0', 'row-1', 'row-2', 'row-3'],
    'a distinct leader and three competitors should not expand into a tied low-signal tail');
  const sent = evidence.length;
  const refused = await ask(rows.map(row => ({...row, hits:1, score:1})));
  assert.equal(refused.status, 'no');
  assert.equal(evidence.length, sent, 'neither leak nor guess on a broad tie');
});

test('brevity requests on plain arithmetic stay local without silencing compound work', () => {
  for (const q of [
    'How much is 846 ÷ 3? Reply concisely!',
    'Quanto dá 85 vezes 15? Responde de forma breve.',
    'Was ist 125 mal 4? Antworte knapp.',
  ]) assert.equal(arithmeticOnly(q), true, q);
  for (const q of [
    'How much is 846 ÷ 3? Reply concisely about the budget.',
    'Quanto dá 85 vezes 15? Responde para faturação.',
    'Was ist 125 mal 4? Antworte knapp. Prüfe die Rechnung.',
    'Will you calculate or summarize this? Answer briefly.',
  ]) assert.equal(arithmeticOnly(q), false, q);
});

test('Claude preserves required actors and conditions in procedure advice without granting actions', async (t) => {
  const prior = process.env.THEHIVECOMB_ROSETTA_FAST;
  const { fakeSystemOne } = await import('./fixtures/system-one.js');
  const model = await fakeSystemOne({pick: 'archive'});
  const key = await privateKey();
  t.after(async () => {
    if (prior === undefined) delete process.env.THEHIVECOMB_ROSETTA_FAST;
    else process.env.THEHIVECOMB_ROSETTA_FAST = prior;
    await fs.rm(path.dirname(key), { recursive: true, force: true });
    await model.close();
  });
  const body = '## Instructions\n1. Stop dispatch.\n2. Ask the administrator to confirm the index.';
  const run = async (rosetta: boolean) => {
    const result = await answerPreload('How do I archive this book?', [{name:'archive',full:'Archive books.'}],
      () => body, {provider:'typesafe',model:'fixture',key_file:key,progressive:true,base_url:model.url},
      { host:'claude',rosetta,signal:AbortSignal.timeout(2000),companionLoad:()=>'load-reference' });
    assert.equal(result.status,'preload');
    assert.ok(result.text && result.text.endsWith('\n\n'+body));
    assert.ok(result.text.includes('load-reference'));
    return result.text;
  };
  process.env.THEHIVECOMB_ROSETTA_FAST='1';
  const original=await run(false);
  assert.match(original,/p_fit/);
  const updated=await run(true);
  assert.match(updated,/each applicable step/i);
  assert.match(updated,/who|responsib/i);
  assert.match(updated,/permission/i);
  assert.match(updated,/recipients/i);
  assert.match(updated,/exceptions/i);
  assert.match(updated,/invent/i);
  assert.equal(model.seen.length,2);
});

test('locally approved Claude advice keeps the same obligations and host body budget', async (t) => {
  const prior = process.env.THEHIVECOMB_ROSETTA_FAST;
  const { runPreload, writePreloadConfig } = await import('../src/gateway/preload.js');
  const key = await privateKey();
  const gatewayDir = path.dirname(key);
  t.after(async () => {
    if (prior === undefined) delete process.env.THEHIVECOMB_ROSETTA_FAST;
    else process.env.THEHIVECOMB_ROSETTA_FAST = prior;
    await fs.rm(gatewayDir, { recursive: true, force: true });
  });
  const revision = 'sha256:' + 'b'.repeat(64);
  await fs.writeFile(path.join(gatewayDir, 'rosetta-advisory.json'), JSON.stringify({version:1,hashes:[revision]}), {mode:0o600});
  await writePreloadConfig(gatewayDir, {keyFile:key,progressive:true,codex:true});
  process.env.THEHIVECOMB_ROSETTA_FAST='1';
  const ask = (host: string) => runPreload({
    host, gatewayDir, message:'Archive incoming books using the checklist', rosetta:true, preliminary:{ name:'archive', revision },
    skills:[{name:'archive',full:'Archive incoming books using the checklist'}], bodyOf:()=> 'A'.repeat(2800),
    signal:AbortSignal.timeout(2000), fetchImpl:async()=>assert.fail('expected no remote call'),
  });
  const claude=await ask('claude');
  assert.equal(claude?.status,'preload');
  assert.match(claude.text || '',/each applicable step/i);
  assert.ok(claude.text?.endsWith('A'.repeat(2800)));
  const codex=await ask('codex');
  assert.equal(codex?.status,'preload');
  assert.equal(codex.text,null);
});

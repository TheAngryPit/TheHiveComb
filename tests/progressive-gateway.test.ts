import type { Answering } from './fixtures/system-one.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { cli } from './fixtures/gateway.js';
import { alphaBody, prompt, withGateway, writeVault } from './fixtures/preload-env.js';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { answerPreload, PreloadRouting, type PreloadConfig, type PreloadSkill } from '../src/gateway/preload.js';

async function cachedPreload(providerModel: string | null | undefined, model = 'jev-1.16.0', reuse = true, fit = 0.02) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'preload-reuse-clock-'));
  const key = path.join(directory, 'fixture.key');
  await fs.writeFile(key, 'synthetic-fixture-key\n', { mode: 0o600 });
  let now = 0;
  let calls = 0;
  const routing = new PreloadRouting(() => now);
  const config: PreloadConfig = { provider: 'typesafe', model, key_file: key, reuse: reuse ? true : undefined, codex: true };
  const skills: PreloadSkill[] = [
    { name: 'alpha-design', full: 'Polish website typography. Use when fonts need improvement. Not for backend work.' },
    { name: 'beta-security', full: 'Audit authentication and authorization.' },
  ];
  const fetchImpl: typeof fetch = async () => {
    calls++;
    const vote = { type: 'choice', choice: 'alpha-design', probabilities: { 'alpha-design': 0.99, 'beta-security': 0.01 } };
    const answers = { pick_a: vote, pick_b: vote, any_fits: { type: 'noul', noul: fit } };
    return Response.json({ answers, model: providerModel });
  };
  const ask = () => answerPreload('What does this term mean?', skills, () => alphaBody, config, {
    host: 'codex', signal: AbortSignal.timeout(1_000), fetchImpl, routing, scope: 'same-scope', stage: commit => commit(),
  });
  return { ask, calls: () => calls, at: (value: number) => { now = value; }, close: async () => { await fs.rm(directory, { recursive: true, force: true }); } };
}

test('pinned Codex no-fit reuses a complete exact decision for ten fixed minutes', async () => {
  const cache = await cachedPreload('jev-1.16.0');
  try {
    assert.equal((await cache.ask()).status, 'no');
    assert.equal((await cache.ask()).status, 'no');
    assert.equal(cache.calls(), 1);
    cache.at(599_999);
    assert.equal((await cache.ask()).status, 'no');
    assert.equal(cache.calls(), 1);
    cache.at(600_000);
    assert.equal((await cache.ask()).status, 'no');
    assert.equal(cache.calls(), 2, 'a cache read does not extend the first decision expiry');
  } finally { await cache.close(); }
});

test('an alias, unconfirmed or mismatched provider model gets only the existing 60-second no-fit reuse', async () => {
  for (const [providerModel, requestedModel] of [
    ['jev-latest', 'jev-latest'], ['jev-1.15.0', 'jev-1.16.0'], [null, 'jev-1.16.0'], [undefined, 'jev-1.16.0'],
  ] as const) {
    const cache = await cachedPreload(providerModel, requestedModel);
    try {
      await cache.ask();
      cache.at(59_999);
      await cache.ask();
      assert.equal(cache.calls(), 1, `${requestedModel}/${String(providerModel)} should use short reuse`);
      cache.at(60_000);
      await cache.ask();
      assert.equal(cache.calls(), 2, `${requestedModel}/${String(providerModel)} must not get long reuse`);
    } finally { await cache.close(); }
  }
});

test('Codex no-fit reuse stays off unless --reuse was opted in', async () => {
  const cache = await cachedPreload('jev-1.16.0', 'jev-1.16.0', false);
  try {
    await cache.ask(); await cache.ask();
    assert.equal(cache.calls(), 2);
  } finally { await cache.close(); }
});

test('positive Codex decisions keep the existing 60-second fixed cache TTL', async () => {
  const cache = await cachedPreload('jev-1.16.0', 'jev-1.16.0', true, 0.95);
  try {
    assert.equal((await cache.ask()).status, 'preload');
    cache.at(59_999);
    assert.equal((await cache.ask()).status, 'preload');
    assert.equal(cache.calls(), 1);
    cache.at(60_000);
    assert.equal((await cache.ask()).status, 'preload');
    assert.equal(cache.calls(), 2);
  } finally { await cache.close(); }
});

test('bounded reuse evicts expired entries before valid ones and caps live entries at 128', () => {
  let now = 0;
  const routing = new PreloadRouting(() => now);
  const noFit = { skill: null, why: 'no_fit' as const, p_fit: 0.02, p_pick: 0.5 };
  for (let i = 0; i < 64; i++) routing.put(`live-${i}`, noFit, 'jev-1.16.0', 600_000);
  for (let i = 0; i < 64; i++) routing.put(`short-${i}`, noFit, 'jev-latest');
  now = 60_000;
  routing.put('new', noFit, 'jev-latest');
  assert.ok(routing.get('live-0'), 'expired entries are pruned before a valid entry is evicted');
  for (let i = 0; i < 130; i++) routing.put(`bounded-${i}`, noFit, 'jev-latest');
  assert.equal(routing.get('bounded-0'), undefined);
  assert.ok(routing.get('bounded-129'));
});

test('reuse is opt-in and isolated across requests, hosts and rollback', async () => {
  const criterion = 'visual design decisions matter'.padEnd(159, 'x') + '🎨';
  const useWhen = criterion + ' Distinctive ending.';
  await withGateway({ answer: {pick:'alpha-design',p:0.95,anyFits:0.95}, preload:true, before: async ({ vault }) => {
    await writeVault(vault, { alphaDescription: `Polish landing page typography. Use when ${useWhen} Not for backend work.` });
  } }, async env => {
    const set = ['preload','--gateway-dir',env.gatewayDir,'--action','set','--key-file',env.keyFile,'--base-url',env.model.url];
    assert.equal(cli([...set,'--progressive','--portuguese','--reuse']).exit,0);
    const message = 'Revisão do projeto. ' + prompt;
    const ask = (run:string) => env.hint({ message, run, preload:'only' }, 'openclaw');
    assert.equal((await ask('first')).calls,1);
    assert.equal(env.model.seen[0]!.body.state.request,message);
    const progressive = env.model.seen[0]!.body.questions;
    assert.equal(progressive.pick_a.criteria['alpha-design'], criterion);
    assert.equal(progressive.pick_b.criteria['alpha-design'], criterion);
    assert.equal(env.model.seen[0]!.body.state.skills['alpha-design'].use_when, useWhen);
    assert.equal(progressive.pick_a.criteria['beta-security'], 'beta-security');
    const repeat = await ask('next');
    assert.equal(repeat.calls,0);
    assert.ok(repeat.text.endsWith(alphaBody));
    assert.equal((await ask('next')).reason,'no_preload');
    assert.equal(env.model.seen.length,1);
    await env.hint({message,run:'different'},'claude');
    await env.hint({message:message+' Cancela.',run:'correction'},'openclaw');
    assert.equal(env.model.seen.length,3);
    assert.equal(cli([...set,'--compact']).exit,0);
    assert.equal((await ask('rollback')).calls,1);
    assert.equal(env.model.seen.length,4);
    assert.equal(env.model.seen[3]!.body.questions.pick_a.criteria['alpha-design'], 'alpha-design');
    assert.equal(env.model.seen[3]!.body.questions.pick_b.criteria['alpha-design'], 'alpha-design');
  });
});

test('editing instructions prevents reuse of an old decision', async () => {
  const { appendFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  await withGateway({ answer: {pick:'alpha-design',p:0.95,anyFits:0.95}, preload:true }, async env => {
    assert.equal(cli(['preload','--gateway-dir',env.gatewayDir,'--action','set','--key-file',env.keyFile,'--base-url',env.model.url,'--reuse']).exit,0);
    const ask = (run:string) => env.hint({ message:prompt, run, preload:'only' }, 'openclaw');
    assert.equal((await ask('first')).calls,1);
    await appendFile(join(env.vault,'alpha-design','SKILL.md'),'New instructions');
    let fresh = await ask('second');
    if (fresh.reason === 'skill_changed') fresh = await ask('retry');
    assert.equal(fresh.calls,1);
    assert.ok(fresh.text.endsWith('New instructions'));
  });
});

test('Codex reuses only complete, confident no-fit decisions for exact, untruncated requests', async () => {
  const noFit = { pick: 'alpha-design', anyFits: 0.02 };
  await withGateway({ answer: noFit, preload: true }, async env => {
    const set = ['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--key-file', env.keyFile, '--base-url', env.model.url, '--codex'];
    assert.equal(cli([...set, '--reuse']).exit, 0);
    const ask = (message: string, session: string) => env.hint({ message, session_id: session, preload: 'auto' }, 'codex');
    const neutral = 'What does this term mean?';
    assert.equal((await ask(neutral, 'one')).action, 'quiet');
    assert.equal((await ask(neutral, 'two')).action, 'quiet');
    assert.equal(env.model.seen.length, 1);
    assert.deepEqual(await env.activations(0), []);
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const rows = (await readFile(join(env.gatewayDir, 'preload.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(rows.map(row => [row.why, !!row.cached]), [['no_fit', false], ['no_fit', true]]);
    const calls = () => env.model.seen.filter(r => 'any_fits' in r.body.questions).length;
    await ask(neutral + ' Actually, please draw it.', 'three');
    assert.equal(calls(), 2);
    for (const [message, answer] of [
      ['x'.repeat(4000), noFit], ['boundary', { ...noFit, anyFits: 0.3 }],
      ['missing vote', { ...noFit, drop: ['pick_b'] }], ['invalid', { ...noFit, anyFits: -1 }],
    ] satisfies Array<[string, Answering]>) {
      env.model.setAnswer(answer);
      const before = calls();
      await ask(message, 'four');
      await ask(message, 'five');
      assert.equal(calls() - before, 2, message.slice(0, 20));
    }
    env.model.setAnswer(noFit);
    assert.equal(cli(set).exit, 0);
    const before = calls();
    await ask(neutral, 'six');
    await ask(neutral, 'seven');
    assert.equal(calls() - before, 2);
  });
});

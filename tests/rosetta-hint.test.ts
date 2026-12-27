import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeHintCalls, codexHintCalls, type HintCalls } from '../src/gateway/router-skill.js';
import { answerHint } from '../src/gateway/hint.js';

const flags = ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST', 'THEHIVECOMB_ROSETTA_SELECTIVE'];
const skills = [{ name: 'alpha', description: 'Build things' }, { name: 'beta', description: 'Review things' }];

test('selective fallback batches independent questions only when enabled and safely small', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hint-batch-'));
  const key = path.join(dir, 'key');
  await fs.writeFile(key, 'test-key', { mode: 0o600 });
  const old = flags.map((name) => process.env[name]);
  try {
    async function run(values: string[], library = skills, response = 'ok', gatesFirst = false, calls?: HintCalls) {
      flags.forEach((name, i) => { process.env[name] = values[i]; });
      const requests: Array<{ state: unknown; questions: Record<string, { type: string; criteria: Record<string, string> }> }> = [];
      let counted = 0;
      const fetchImpl: typeof fetch = async (_url, init) => {
        const body: (typeof requests)[number] = JSON.parse(String(init?.body));
        requests.push(body);
        if (response === 'refused') return new Response('', { status: 403 });
        const answers = Object.fromEntries(Object.entries(body.questions).map(([id, q]) => {
          if (q.type === 'noul') return [id, { type: 'noul', noul: id === 'is_task' || id.startsWith('fits_') ? 0.95 : 0.05 }];
          const options = Object.keys(q.criteria);
          return [id, { type: 'choice', choice: options.includes('alpha') ? 'alpha' : options[0], probabilities: Object.fromEntries(options.map((n) => [n, n === (options.includes('alpha') ? 'alpha' : options[0]) ? 0.9 : 0.1 / (options.length - 1)])) }];
        }));
        if (response === 'incomplete') delete answers.is_task;
        if (response.startsWith('missing:')) delete answers[response.slice(8)];
        if (response === 'range:gate') answers.is_task = { type: 'noul', noul: 1.01 };
        if (response === 'range:choice') answers.skill = { type: 'choice', choice: 'alpha', probabilities: { alpha: -0.5 } };
        if (response === 'range:other') answers.skill = { type: 'choice', choice: 'alpha', probabilities: { beta: 0.96 } };
        if (response === 'range:fit' && answers.fits_0) answers.fits_0 = { type: 'noul', noul: 1.5 };
        if (response === 'incomplete:fit') delete answers.fits_1;
        if (response === 'partial:scores' && answers.skill_r) {
          for (const name of ['skill', 'skill_r']) answers[name] = { type: 'choice', choice: 'alpha', probabilities: { alpha: 0.9 } };
        }
        if (response === 'invalid:gate') answers.missing_context = { type: 'noul', noul: null };
        if (response === 'invalid:choice') answers.skill = { type: 'choice', choice: 'alpha', probabilities: { alpha: null } };
        if (response === 'quiet' && answers.is_task) answers.is_task = { type: 'noul', noul: 0.05 };
        if (response === 'unfamiliar') for (const [id, q] of Object.entries(body.questions)) {
          if (q.type === 'choice') answers[id] = { type: 'unknown' };
        }
        return Response.json({ model: 'test-model', answers });
      };
      const result = await answerHint({ message: 'build a thing', previous: 'earlier' }, library, { provider: 'typesafe', model: 'test-model', key_file: key }, { signal: AbortSignal.timeout(5000), fetchImpl, gatesFirst, ...(calls ? { calls } : {}), count: () => { counted++; } });
      return { result, requests, counted };
    }
    const off = await run(['0', '1', '1']);
    const on = await run(['1', '1', '1']);
    assert.equal(off.requests.length, 3);
    assert.equal(on.requests.length, 2);
    assert.equal(on.counted, 2);
    assert.deepEqual(on.result, { ...off.result, calls: 2 });
    assert.deepEqual(on.requests[0].state, off.requests[0].state);
    assert.deepEqual(on.requests[0].questions, { ...off.requests[0].questions, ...off.requests[1].questions });
    assert.deepEqual(on.requests[1], off.requests[2]);
    for (let i = 0; i < flags.length; i++) {
      const values = ['1', '1', '1']; values[i] = '0';
      assert.equal((await run(values)).requests.length, 3);
    }
    const large = [{ name: 'alpha', description: 'a'.repeat(45000) }, skills[1]];
    assert.equal((await run(['1', '1', '1'], large)).requests.length, 3);
    const many = Array.from({ length: 256 }, (_, i) => ({ name: `skill-${i}`, description: 'task' }));
    assert.equal((await run(['1', '1', '1'], many)).requests.length, 6);
    const incomplete = await run(['1', '1', '1'], skills, 'incomplete');
    assert.equal(incomplete.requests.length, 1);
    assert.equal(incomplete.result.status, 'ok');
    if (incomplete.result.status === 'ok') assert.equal(incomplete.result.why, 'incomplete_answer');
    const unfamiliar = await run(['1', '1', '1'], skills, 'unfamiliar');
    assert.equal(unfamiliar.requests.length, 1);
    assert.equal(unfamiliar.result.status, 'ok');
    if (unfamiliar.result.status === 'ok') assert.equal(unfamiliar.result.action, 'quiet');
    for (const id of ['is_task', 'missing_context', 'prose', 'named', 'skill', 'skill_r']) {
      const partial = await run(['1', '1', '1'], skills, `missing:${id}`);
      assert.equal(partial.requests.length, 1);
      assert.equal(partial.result.status, 'ok');
      if (partial.result.status === 'ok') assert.equal(partial.result.why, 'incomplete_answer');
    }
    for (const response of ['invalid:gate', 'invalid:choice', 'range:gate', 'range:choice', 'range:other', 'partial:scores']) {
      const invalid = await run(['1', '1', '1'], skills, response);
      assert.equal(invalid.requests.length, 1);
      if (invalid.result.status === 'ok') assert.equal(invalid.result.why, 'incomplete_answer');
      else assert.fail('invalid response must fail closed');
    }
    for (const response of ['range:fit', 'incomplete:fit']) {
      const bad = await run(['1', '1', '1'], skills, response);
      assert.equal(bad.requests.length, 2);
      assert.equal(bad.result.status, 'ok');
      if (bad.result.status === 'ok') assert.equal(bad.result.why, 'incomplete_answer');
    }
    for (const calls of [claudeHintCalls('theangry-skills'), codexHintCalls('theangry-skills')]) {
      const propose = (flags: string[], mode: string) => run(flags, skills, mode, true, calls);
      const old = await propose(['1', '1', '0'], 'ok');
      const fresh = await propose(['1', '1', '1'], 'ok');
      if (fresh.result.status !== 'ok' || old.result.status !== 'ok') assert.fail('hint unavailable');
      assert.equal(fresh.result.action, 'hint');
      assert.match(fresh.result.text!, /who acts/);
      assert.ok(fresh.result.text!.endsWith(old.result.text!));
      assert.ok(Buffer.byteLength(JSON.stringify(fresh.result.text)) < 2200);
      assert.doesNotMatch(old.result.text!, /who acts/);
      const silent = await propose(['1', '1', '1'], 'quiet');
      if (silent.result.status !== 'ok') assert.fail('gates unavailable');
      assert.equal(silent.result.text, null);
    }
    const quiet = await run(['1', '1', '1'], skills, 'quiet', true);
    assert.equal(quiet.requests.length, 1);
    assert.equal(quiet.counted, 1);
    assert.deepEqual(Object.keys(quiet.requests[0].questions).sort(), ['is_task', 'missing_context', 'named', 'prose']);
    if (quiet.result.status === 'ok') { assert.equal(quiet.result.why, 'not_a_task'); assert.equal(quiet.result.calls, 1); }
    const active = await run(['1', '1', '1'], skills, 'ok', true);
    assert.equal(active.requests.length, 3);
    assert.equal(active.counted, 3);
    assert.deepEqual(active.result, { ...off.result, calls: 3 });
    assert.deepEqual(active.requests, off.requests);
    assert.equal((await run(['0', '1', '1'], skills, 'quiet', true)).requests.length, 2);
    const refused = await run(['1', '1', '1'], skills, 'refused');
    assert.equal(refused.requests.length, 1);
    assert.deepEqual(refused.result, { status: 'unavailable', reason: 'decision_model_failed', detail: 'unavailable: credentials_refused' });
  } finally {
    flags.forEach((name, i) => { if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i]; });
    await fs.rm(dir, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPreloadRequest } from '../../dist/src/gateway/preload.js';
import { compactRequest } from '../jev-router/compact.mjs';
import { loadLibrary, loadSuite } from '../jev-router/lib.mjs';

test('compact candidate keeps all descriptions, exclusions, both orders and the fit question', async t => {
  const { dir, tasks } = loadSuite('test');
  const { skills } = await loadLibrary(dir);
  const bytes = request => Buffer.byteLength(JSON.stringify({ ...request, model:'jev-latest' }));
  let original = 0, compact = 0;
  for (const task of tasks) {
    const base = buildPreloadRequest(task.prompt, skills);
    const candidate = buildPreloadRequest(task.prompt, skills, true);
    assert.equal(JSON.stringify(candidate), JSON.stringify(compactRequest(task.prompt, skills)));
    assert.deepEqual(candidate.state, base.state);
    assert.deepEqual(candidate.questions.any_fits, base.questions.any_fits);
    for (const key of ['pick_a','pick_b']) {
      const expected = Object.keys(base.questions[key].criteria);
      assert.equal(expected.length,80);
      assert.deepEqual(Object.keys(candidate.questions[key].criteria), expected);
      assert.deepEqual(Object.values(candidate.questions[key].criteria), expected);
    }
    original += bytes(base);
    compact += bytes(candidate);
  }
  t.diagnostic(JSON.stringify({ original, compact, cases:tasks.length }));
  assert.ok(compact < original / 2);
});

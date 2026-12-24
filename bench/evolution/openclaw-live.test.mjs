import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { assess } from './openclaw-live.mjs';

const fixture = () => {
  const task = { id: 'case', prompt: 'example', expected: 'skill' };
  const rows = [{ harness: 'openclaw-0123456789abcdef', prompt_sha256: createHash('sha256').update(task.prompt).digest('hex'), decision: 'preload', skill: 'skill', ms: 12, why: 'preload' }];
  const sessions = [{ key: 'key', sessionId: 'session' }];
  const runs = [{ host: 'openclaw', harness: 'openclaw-0123456789abcdef', session_id: 'session', run_id: 'run' }];
  const receipts = [{ ...runs[0], skill_id: 'skill', activation_source: 'preload', delivered: 1 }];
  return [task, rows, sessions, 'key', runs, receipts, { status: 'ok', result: { meta: { agentMeta: { model: 'example-model', usage: { input: 2, output: 1 } } } } }, 5, 'openclaw-0123456789abcdef'];
};
test('dry mode is default and lists exactly three cases', () => {
  const output = JSON.parse(execFileSync(process.execPath, ['bench/evolution/openclaw-live.mjs'], { encoding: 'utf8' }));
  assert.equal(output.mode, 'dry'); assert.equal(output.cases.length, 3);
});
test('reports correlated delivery without exposing identifiers', () => {
  const result = assess(...fixture());
  assert.equal(result.delivery, 'confirmed'); assert.equal(result.application, 'unknown'); assert.equal(result.selection_matches, true);
  assert.ok(!JSON.stringify(result).includes('session'));
});
test('fails closed on ambiguous or missing evidence', () => {
  for (const index of [1, 2, 4, 5]) {
    const args = fixture(); args[index] = []; assert.throws(() => assess(...args));
    const duplicate = fixture(); duplicate[index].push(duplicate[index][0]); assert.throws(() => assess(...duplicate));
  }
});
test('abstention needs a completed run and no preload delivery', () => {
  const args = fixture(); args[0].expected = null; args[1][0].decision = 'no'; args[1][0].skill = null; args[1][0].why = 'no_fit'; args[5] = [];
  assert.equal(assess(...args).delivery, 'not_selected');
  args[5] = [{ ...args[4][0], activation_source: 'preload', delivered: 1 }]; assert.throws(() => assess(...args));
});

test('enforces installed harness, positive duration and exactly one preload delivery', () => {
  let args = fixture(); args[8] = 'openclaw-aaaaaaaaaaaaaaaa'; assert.throws(() => assess(...args));
  args = fixture(); args[7] = 0; assert.throws(() => assess(...args));
  args = fixture(); args[5].push({ ...args[5][0], skill_id: 'other' }); assert.throws(() => assess(...args));
  args = fixture(); args[1][0].ms = null; assert.throws(() => assess(...args));
  args = fixture(); args[6].result.meta.agentMeta.model = null; assert.throws(() => assess(...args));
});

test('empty catalogs and inconclusive decisions cannot pass the neutral control', () => {
  const args = fixture();
  args[0].expected = null;
  args[5] = [];
  for (const why of ['no_skills', 'undecided_fit', 'incomplete_answer', 'already_seen']) {
    Object.assign(args[1][0], {decision: 'no', skill: null, why});
    assert.equal(assess(...args).selection_matches, false);
  }
});

test('rejects conflicting response and ledger identities and labels anonymous decisions', () => {
  const args = fixture();
  assert.equal(assess(...args).decision_binding, 'prompt_window');
  args[1][0].run_id = 'run';
  assert.equal(assess(...args).decision_binding, 'identifier');
  for (const field of ['run_id', 'session_id', 'runId', 'sessionId']) {
    for (const record of [args[1][0], args[6], args[6].result.meta.agentMeta]) {
      record[field] = 'unrelated';
      assert.throws(() => assess(...args), /mismatch/);
      delete record[field];
    }
  }
});

test('the host usage snapshot alone cannot establish whole-turn provider totals', () => {
  const args = fixture();
  const usage = { input: 2, cacheRead: 6157, cacheWrite: 396, output: 860 };
  args[6].result.meta.agentMeta.usage = usage;
  const result = assess(...args);
  assert.deepEqual(result.usage, usage);
  assert.equal(result.usage_source, 'openclaw_agent_meta');
  assert.equal(result.usage_coverage, 'unknown');
});

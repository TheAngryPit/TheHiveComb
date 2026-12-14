import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { compareRuns } from './compare.mjs';

const roots = [];
test.after(async () => { await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))); });

async function makeRun({ host = 'claude', model = 'Luna', hostVersion = '1.0', armRows, arms, taskIds = ['target', 'none'] } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'bench-comparison-'));
  roots.push(root);
  const manifest = {
    schema: 'thehivecomb.bench.run.v1', suite: 'fixture', host, host_version: hostVersion,
    model, arms: arms ?? [{ id: 'native', status: 'run' }, { id: 'comb', status: 'run' }, { id: 'executor', status: 'not_run', reason: 'Executor app does not expose the fixture skills' }],
    requested_arms: ['native', 'comb', 'executor'], min_turn_ms: 1000, trials: 1, split: 'test', tasks: taskIds,
    command: 'fixture', created_at: '2026-12-14T00:00:00Z', finished_at: '2026-12-14T00:01:00Z',
  };
  const tasks = [
    { id: 'target', prompt: 'do a thing', target: 'right', split: 'test' },
    { id: 'none', prompt: 'small answer', target: null, split: 'test' },
  ];
  await writeFile(path.join(root, 'run.json'), JSON.stringify(manifest));
  await writeFile(path.join(root, 'tasks.jsonl'), tasks.filter((row) => taskIds.includes(row.id)).map((row) => JSON.stringify(row)).join('\n') + '\n');
  await writeFile(path.join(root, 'records.jsonl'), (armRows ?? []).map((row) => JSON.stringify({
    suite: 'fixture', host, host_version: hostVersion, model, arm: 'native', task: 'target', split: 'test', trial: 1,
    loaded: [], first_load: null, answer_chars: 0, duration_ms: 1000, tool_calls: 0, exit: 0,
    error: null, error_class: null, miss_cause: null, tokens: null, hook_fired: null, ...row,
  })).join('\n') + ((armRows ?? []).length ? '\n' : ''));
  return root;
}

test('reports delivery, clean abstention, efficiency and not_run reasons without hiding missing trials', async () => {
  const run = await makeRun({ armRows: [
    { task: 'target', loaded: ['right'], duration_ms: 1200, tool_calls: 1, tokens: 100 },
    { task: 'none', loaded: [], duration_ms: 800, tool_calls: 0, tokens: null },
    { arm: 'comb', task: 'target', loaded: ['wrong'], preload: { skill: 'wrong', p_fit: 0.9, p_pick: 0.9 }, duration_ms: 500, tool_calls: 2, tokens: 50 },
    { arm: 'comb', task: 'none', loaded: ['wrong'], error: 'slow response', error_class: 'infrastructure', duration_ms: 4000, tool_calls: 1, tokens: 200 },
  ] });
  const result = await compareRuns([run]);
  assert.equal(result.cohorts.length, 1);
  const arms = Object.fromEntries(result.cohorts[0].arms.map((arm) => [arm.id, arm]));
  assert.deepEqual(arms.native.target_delivered, { count: 1, denominator: 1 });
  assert.deepEqual(arms.native.clean_no_skill, { count: 1, denominator: 1 });
  assert.equal(arms.native.median_tokens, 100);
  assert.equal(arms.comb.infrastructure_errors, 1);
  assert.equal(arms.comb.missing_test_trials, 0);
  assert.deepEqual(arms.comb.target_delivered, { count: 0, denominator: 1 });
  assert.deepEqual(arms.comb.wrong_delivery, { count: 1, denominator: 1 });
  assert.equal(arms.comb.median_latency_ms, 500);
  assert.equal(arms.comb.median_tokens, 50);
  assert.equal(arms.executor.status, 'not_run');
  assert.equal(arms.executor.not_run_records, 1);
  assert.match(arms.executor.not_run_reasons[0], /does not expose/);
});

test('separates host and model cohorts instead of pooling the same arm', async () => {
  const native = [{ task: 'target', loaded: ['right'] }, { task: 'none', loaded: [] }];
  const first = await makeRun({ armRows: native });
  const second = await makeRun({ model: 'Astra', armRows: native });
  const third = await makeRun({ host: 'codex', armRows: native });
  const result = await compareRuns([first, second, third]);
  assert.equal(result.cohorts.length, 3);
  assert.deepEqual(new Set(result.cohorts.map((cohort) => cohort.model)), new Set(['Luna', 'Astra']));
  assert.deepEqual(new Set(result.cohorts.map((cohort) => cohort.host)), new Set(['claude', 'codex']));
  assert.ok(result.cohorts.every((cohort) => cohort.arms.find((arm) => arm.id === 'native').recorded_test_trials === 2));
});

test('retains a model split inside one run without pretending absent arm trials ran', async () => {
  const run = await makeRun({ armRows: [
    { task: 'target', loaded: ['right'], model: 'Luna' },
    { task: 'none', loaded: [], model: 'Luna' },
    { task: 'target', arm: 'comb', loaded: ['right'], model: 'Astra' },
    { task: 'none', arm: 'comb', loaded: [], model: 'Astra' },
  ] });
  const result = await compareRuns([run]);
  assert.equal(result.cohorts.length, 2);
  const luna = result.cohorts.find((cohort) => cohort.model === 'Luna');
  const astra = result.cohorts.find((cohort) => cohort.model === 'Astra');
  assert.equal(luna.arms.find((arm) => arm.id === 'comb').expected_test_trials, null);
  assert.equal(astra.arms.find((arm) => arm.id === 'native').expected_test_trials, null);
});

test('rejects records whose task identity is absent from the bundled task list', async () => {
  const run = await makeRun({ armRows: [{ task: 'unknown', loaded: [] }] });
  await assert.rejects(compareRuns([run]), /task absent from tasks.jsonl/);
});

test('does not pool runs with unequal test-task sets and emits no local paths', async () => {
  const first = await makeRun({ armRows: [{ task: 'target', loaded: ['right'] }, { task: 'none', loaded: [] }] });
  const second = await makeRun({ taskIds: ['target'], armRows: [{ task: 'target', loaded: ['right'] }] });
  const result = await compareRuns([first, second]);
  assert.equal(result.cohorts.length, 2);
  assert.deepEqual(result.input_runs.map((item) => item.source_run), [1, 2]);
  assert.equal(JSON.stringify(result).includes(os.tmpdir()), false);
});

test('redacts local paths from eligibility reasons', async () => {
  const run = await makeRun({ arms: [{ id: 'executor', status: 'not_run', reason: 'needs a private file at /Users/pit/Secrets/auth.json' }] });
  const result = await compareRuns([run]);
  const executor = result.cohorts[0].arms.find((arm) => arm.id === 'executor');
  assert.equal(executor.not_run_reasons[0].includes('/Users/'), false);
  assert.match(executor.not_run_reasons[0], /\[local path\]/);
});

test('same IDs with different requests remain separate, mismatched hosts fail', async () => {
  const first = await makeRun({ armRows: [{}] });
  const second = await makeRun({ armRows: [{}] });
  const file = path.join(second, 'tasks.jsonl');
  const { readFile } = await import('node:fs/promises');
  await writeFile(file, (await readFile(file, 'utf8')).replace('do a thing', 'other request'));
  assert.equal((await compareRuns([first,second])).cohorts.length, 2);
  const mismatch = await makeRun({ armRows: [{host:'codex'}] });
  await assert.rejects(compareRuns([mismatch]), /contradicts/);
});

test('separates native skill budget warnings from agent text and missing transcripts', async () => {
  const root = await makeRun({host:'codex',armRows:[{}, {task:'none'}]});
  const dir = path.join(root,'transcripts','native');
  await mkdir(dir,{recursive:true});
  const file = path.join(dir,'target.1.jsonl');
  const message = 'Exceeded skills context budget. All skill descriptions were removed.';
  for (const type of ['error','agent_message']) {
    await writeFile(file, JSON.stringify({type:'item.completed',item:{type,message}}) + '\n{"type":"turn.completed"}');
    const result = (await compareRuns([root])).cohorts[0].arms.find(a => a.id === 'native');
    assert.equal(result.skill_budget_warnings, type === 'error' ? 1 : 0);
    assert.equal(result.skill_budget_unknown, 1);
  }
});

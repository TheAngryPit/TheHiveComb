import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { link, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyze, validateManifest, writeWorkshopDraft } from './pilot.mjs';

const receiptCli = `
const run = process.argv[process.argv.indexOf('--run-id') + 1];
const finished = {at:30,host:'openclaw',harness:'openclaw-0123456789abcdef',agent:'agent-a',session_id:'session-a',run_id:run};
const activations = run === 'comb-used'
  ? [{...finished,at:20,skill_id:'format-card',skill_revision:'sha256:abc',revision_status:'complete',activation_source:'shortcut',delivered:1}]
  : run === 'mixed-run' ? [{...finished,at:20,session_id:'session-other',skill_id:'format-card',skill_revision:'sha256:abc',revision_status:'complete',activation_source:'shortcut',delivered:1}]
  : run === 'late-run' ? [{...finished,at:40,skill_id:'format-card',skill_revision:'sha256:abc',revision_status:'complete',activation_source:'shortcut',delivered:1}]
  : run === 'partial-run' ? [{...finished,at:20,skill_id:'format-card',skill_revision:'sha256:abc',revision_status:'partial',activation_source:'shortcut',delivered:1}]
  : run.startsWith('evidence-') ? [{...finished,at:20,skill_id:'other',skill_revision:'sha256:'+'a'.repeat(64),revision_status:'complete',activation_source:'shortcut',delivered:1}]
  : [];
console.log(JSON.stringify({status:'ok',activations,finished}));
`;

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'comb-outcomes-'));
  await mkdir(path.join(dir, 'artifacts'));
  await writeFile(path.join(dir, 'replay.mjs'), receiptCli);
  return dir;
}

function manifest(rows) {
  return {
    schema: 'thehivecomb.outcomes.v1',
    artifactRoot: 'artifacts',
    tasks: rows.map((row) => ({ id: row.id, category: row.category, candidateSkill: row.candidateSkill, check: { type: 'json-required', keys: ['id', 'result.ok'] } })),
    runs: rows.flatMap((row) => ['native', 'comb'].map((arm) => ({ taskId: row.id, arm, runId: `${row.id}-${arm}`, artifact: `${row.id}-${arm}.json` }))),
  };
}

async function context(dir, input) {
  for (const run of input.runs) {
    const success = run.arm === 'native' || run.taskId === 'case-one';
    await writeFile(path.join(dir, 'artifacts', run.artifact), JSON.stringify(success ? { id: run.taskId, result: { ok: true }, privateText: 'never in output' } : { id: run.taskId, result: {} }));
  }
  return { manifestDir: dir, gatewayDir: path.join(dir, 'gateway'), cli: path.join(dir, 'replay.mjs'), harnessId: 'openclaw-0123456789abcdef' };
}

test('paired outcomes use artifact checks, preserve exact receipt revisions, and activation never scores as success', async () => {
  const dir = await setup();
  try {
    const input = manifest([{ id: 'case-one', category: 'cards' }, { id: 'case-two', category: 'cards' }]);
    input.runs.find((run) => run.taskId === 'case-two' && run.arm === 'comb').runId = 'comb-used';
    const report = await analyze(input, await context(dir, input));
    assert.deepEqual(report.summary, { tasks: 2, nativePass: 2, combPass: 1, comparisons: { same: 1, inconclusive: 0, comb_pass_native_fail: 0, native_pass_comb_fail: 1 } });
    assert.deepEqual(report.tasks[1].comb.receipt.revisions, [{ skill: 'format-card', revision: 'sha256:abc', revisionStatus: 'complete', delivered: true, source: 'shortcut' }]);
    assert.equal(report.tasks[1].comb.composition, 'single-skill');
    assert.equal(report.tasks[1].comb.outcome, 'fail');
    assert.deepEqual(report.skillGapDrafts, [], 'an activation alone does not count as a missing skill opportunity');
    assert.equal(JSON.stringify(report).includes('privateText'), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('missing files and outside-root symlinks are unknown, invalid output is a checked failure, and incomplete receipts cannot suggest gaps', async () => {
  const dir = await setup();
  try {
    const input = manifest([{ id: 'case-one', category: 'cards', candidateSkill: 'format-card' }]);
    const options = await context(dir, input);
    await writeFile(path.join(dir, 'artifacts', 'case-one-native.json'), '{');
    await writeFile(path.join(dir, 'outside.json'), JSON.stringify({ id: 'secret', result: { ok: true } }));
    await rm(path.join(dir, 'artifacts', 'case-one-comb.json'));
    await symlink(path.join(dir, 'outside.json'), path.join(dir, 'artifacts', 'case-one-comb.json'));
    const report = await analyze(input, options);
    assert.equal(report.tasks[0].native.outcome, 'fail');
    assert.equal(report.tasks[0].native.reason, 'invalid_json');
    assert.equal(report.tasks[0].comb.outcome, 'unknown');
    assert.equal(report.tasks[0].comb.reason, 'artifact_outside_root');
    assert.equal(report.tasks[0].comparison, 'inconclusive');
    assert.deepEqual(report.skillGapDrafts, []);
    await rm(path.join(dir, 'artifacts', 'case-one-native.json'));
    const missing = await analyze(manifest([{ id: 'case-one', category: 'cards', candidateSkill: 'format-card' }]), { manifestDir: dir });
    assert.equal(missing.tasks[0].native.reason, 'artifact_missing');
    assert.equal(missing.tasks[0].comb.receipt.state, 'unavailable');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a Workshop draft needs three independent failed tasks across two categories with complete replay and omits artifact content', async () => {
  const dir = await setup();
  try {
    const input = manifest([
      { id: 'case-one', category: 'cards', candidateSkill: 'format-card' },
      { id: 'case-two', category: 'cards', candidateSkill: 'format-card' },
      { id: 'case-three', category: 'reports', candidateSkill: 'format-card' },
    ]);
    const options = await context(dir, input);
    const runs = input.runs.filter((run) => run.arm === 'comb');
    assert.deepEqual((await analyze(input, options)).skillGapDrafts, []);
    for (const run of runs) run.runId = 'evidence-' + run.taskId;
    for (const run of runs) await writeFile(path.join(dir, 'artifacts', run.artifact), JSON.stringify({ id: run.taskId, result: {} , secret: 'private' }));
    for (const run of input.runs.filter((row) => row.arm === 'native')) await writeFile(path.join(dir, 'artifacts', run.artifact), JSON.stringify({ id: run.taskId, result: { ok: true } }));
    const report = await analyze(input, options);
    assert.equal(report.skillGapDrafts.length, 1);
    assert.equal(report.skillGapDrafts[0].failedTasks, 3);
    const draft = await writeWorkshopDraft(report, path.join(dir, 'draft'));
    const body = await readFile(draft, 'utf8');
    assert.match(body, /Human review required/);
    assert.ok(body.includes('/learn ') && body.includes('$skill-creator '));
    runs[0].runId = 'empty-run';
    assert.deepEqual((await analyze(input, options)).skillGapDrafts, []);
    assert.doesNotMatch(body, /private|secret/);
    await assert.rejects(() => writeWorkshopDraft(report, path.join(dir, 'draft')), { code: 'EEXIST' });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('ambiguous and duplicated run/artifact records are rejected at the manifest boundary', () => {
  const base = manifest([{ id: 'case-one', category: 'cards' }]);
  assert.throws(() => validateManifest({ ...base, runs: [...base.runs, base.runs[1]] }), /duplicate_run/);
  assert.throws(() => validateManifest({ ...base, runs: base.runs.map((run) => ({ ...run, runId: 'same-run' })) }), /duplicate_run_id/);
  assert.throws(() => validateManifest({ ...base, runs: base.runs.map((run) => ({ ...run, artifact: 'same.json' })) }), /duplicate_artifact/);
  assert.throws(() => validateManifest({ ...base, runs: base.runs.slice(0, 1) }), /incomplete_pair/);
});

test('artifact aliases that resolve to the same file are rejected before scoring', async () => {
  const dir = await setup();
  try {
    const input = manifest([{ id: 'case-one', category: 'cards' }]);
    const first = path.join(dir, 'artifacts', 'case-one-native.json');
    await writeFile(first, JSON.stringify({ id: 'case-one', result: { ok: true } }));
    await symlink(first, path.join(dir, 'artifacts', 'case-one-comb.json'));
    await assert.rejects(() => analyze(input, { manifestDir: dir }), /duplicate_artifact/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('mixed-session replay rows stay ambiguous and cannot support an unmet-skill claim', async () => {
  const dir = await setup();
  try {
    const input = manifest([{ id: 'case-one', category: 'cards', candidateSkill: 'format-card' }]);
    input.runs.find((run) => run.arm === 'comb').runId = 'mixed-run';
    const report = await analyze(input, await context(dir, input));
    assert.equal(report.tasks[0].comb.receipt.state, 'ambiguous');
    assert.equal(report.tasks[0].comb.receipt.evidenceComplete, false);
    assert.deepEqual(report.tasks[0].comb.receipt.revisions, []);
    assert.deepEqual(report.skillGapDrafts, []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('activations after run completion or with partial revision evidence cannot support an unmet-skill claim', async () => {
  const dir = await setup();
  try {
    for (const [runId, expectedState] of [['late-run', 'ambiguous'], ['partial-run', 'available']]) {
      const input = manifest([{ id: 'case-one', category: 'cards', candidateSkill: 'format-card' }]);
      input.runs.find((run) => run.arm === 'comb').runId = runId;
      const options = await context(dir, input);
      await writeFile(path.join(dir, 'artifacts', 'case-one-comb.json'), JSON.stringify({ id: 'case-one', result: {} }));
      const report = await analyze(input, options);
      assert.equal(report.tasks[0].comb.receipt.state, expectedState);
      assert.equal(report.tasks[0].comb.receipt.evidenceComplete, false);
      assert.deepEqual(report.skillGapDrafts, []);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('CLI reports invalid manifests without leaking local paths', async () => {
  const dir = await setup();
  try {
    const invalid = path.join(dir, 'private-manifest.json');
    await writeFile(invalid, '{');
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./pilot.mjs', import.meta.url)), '--manifest', invalid], { encoding: 'utf8' });
    assert.equal(result.status, 2);
    assert.equal(result.stderr.trim(), 'manifest_unavailable_or_invalid');
    assert.equal(result.stderr.includes(dir), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('hard-linked artifacts are rejected as reused evidence', async () => {
  const dir = await setup();
  try {
    const input = manifest([{ id: 'case-one', category: 'cards' }]);
    const first = path.join(dir, 'artifacts', 'case-one-native.json');
    await writeFile(first, JSON.stringify({ id: 'case-one', result: { ok: true } }));
    await link(first, path.join(dir, 'artifacts', 'case-one-comb.json'));
    await assert.rejects(() => analyze(input, { manifestDir: dir }), /duplicate_artifact/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('pair repeat trials by prompt and round, keeping fresh input separate from total usage', async () => {
  const { compare } = await import('./paired.mjs');
  const panel = [{ id: 'a', target: null }, { id: 'b', target: 'draft' }];
  const rows = ['native', 'comb'].flatMap((arm, i) => panel.flatMap(({ id, target }, j) =>
    [1, 2].map(rep => ({ arm, id, target, rep, valid: true, complete: true, input: 100, cached: 30,
      output: 4, tokens: 104, ms: (i ? [80, 90, 150, 500] : [100, 200, 300, 400])[2 * j + rep - 1] }))));
  const run = data => compare(panel, data, 'native', 'comb');
  const result = run([...rows.slice(4).reverse(), ...rows.slice(0, 4)]);
  assert.equal(result.all.pairedMs, -65);
  assert.equal(result.neutral.pairedMs, -65);
  assert.equal(result.skill.pairedMs, -25);
  assert.equal(result.all.faster, 3);
  assert.equal(result.all.control.fresh, 280);
  assert.equal(result.all.treatment.total, 416);
  assert.throws(() => run(rows.slice(1)), /Incomplete/);
  assert.throws(() => run(rows.concat(rows[0])), /Invalid trial/);
  for (const change of [{ valid: false }, { target: 'draft' }, { cached: 101 }, { tokens: 74 }, { ms: NaN }]) {
    assert.throws(() => run([{ ...rows[0], ...change }, ...rows.slice(1)]), /Invalid/);
  }
});

test('the published Codex replay covers both budgets and all three delivery paths', async () => {
  const { compare } = await import('./paired.mjs');
  const panel = JSON.parse(await readFile(new URL('./codex-v1-repeat.json', import.meta.url), 'utf8'));
  const usage = await readFile(new URL('./codex-v1-usage.jsonl', import.meta.url), 'utf8');
  const rows = usage.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(rows.length, 160);
  for (const task of panel) {
    assert.equal(task.criteria.length, 5);
    if (task.target !== null) await readFile(new URL('../suite/v1/skills/' + task.target + '/SKILL.md', import.meta.url));
  }
  for (const arm of ['limited', 'compact', 'automatic', 'executor']) {
    const { skill, neutral } = compare(panel, rows, 'native', arm);
    assert.equal(skill.pairs, 20);
    assert.equal(neutral.pairs, 12);
  }
});

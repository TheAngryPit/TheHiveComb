import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { loadSuite } from '../src/bench/suite.js';
import { armRow, bench, flagsFor, jsonLines, machineFor, rateOf, reportJson, type Machine } from './fixtures/bench-machine.js';
import { isRecord } from './fixtures/is-record.js';
import { fakeSystemOne, type Answering } from './fixtures/system-one.js';

const keyText = `ts-preload-secret-${process.pid}-${Date.now()}`;

function benchAsync(machine: Machine, args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ exit: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src/cli.js'), 'bench', ...args], { cwd: machine.scratch, env: { ...machine.env, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.once('close', (code) => resolve({ exit: code, stdout, stderr }));
  });
}

async function keyFile(machine: Machine): Promise<string> {
  const file = path.join(machine.scratch, 'source', 'typesafe.key');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${keyText}\n`, { mode: 0o600 });
  return file;
}

const hookText = (transcript: string): string => transcript.split('\n').filter(Boolean).flatMap((line): string[] => {
  const event: unknown = JSON.parse(line);
  return isRecord(event) && event.subtype === 'hook_response' ? [String(event.output)] : [];
}).join('\n');

type Finished = { machine: Machine; model: Awaited<ReturnType<typeof fakeSystemOne>>; out: string; source: string };

async function runArms(t: TestContext, answering: Answering & { status?: number }, tasks: string, arms: string, env: NodeJS.ProcessEnv = {}): Promise<Finished> {
  const machine = await machineFor(t);
  const model = await fakeSystemOne(answering);
  t.after(() => model.close());
  const source = await keyFile(machine);
  const out = path.join(machine.scratch, 'run');
  const run = await benchAsync(machine, ['run', '--host', 'claude', '--arms', arms, '--trials', '1', '--tasks', tasks, '--out', out, ...flagsFor(machine, ['--typesafe-key-file', source, '--typesafe-base-url', model.url])], { FAKE_AGENT_RUN_HOOK: '1', ...env });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  return { machine, model, out, source };
}

const transcriptOf = (out: string, arm: string, task: string) => fs.readFile(path.join(out, 'transcripts', arm, `${task}.1.jsonl`), 'utf8');
const recordOf = async (out: string, arm: string, task: string) => {
  const row = (await jsonLines(path.join(out, 'records.jsonl'))).find((record) => record.arm === arm && record.task === task);
  assert.ok(row, `no record for ${arm} ${task}`);
  return row;
};
const ledgerOf = (out: string) => jsonLines(path.join(out, 'preload', 'comb-preload.jsonl'));

test('a confident answer puts the target skill body into the hook output, with a header that names the skill, and comb-hook keeps its fixed reminder', async (t) => {
  const { out } = await runArms(t, { pick: 'tide-chart', p: 0.95, fits: 0.95 }, 't1', 'comb-hook,comb-preload');
  const preloaded = hookText(await transcriptOf(out, 'comb-preload', 't1'));
  assert.match(preloaded, /^Preloaded skill: tide-chart \(p_fit 0\.\d+, p_pick 0\.\d+\)/);
  assert.match(preloaded, /# tide-chart/);
  assert.match(preloaded, /First step for tide-chart\./);
  assert.match(preloaded, /Second step for tide-chart\./);
  const plain = hookText(await transcriptOf(out, 'comb-hook', 't1'));
  assert.doesNotMatch(plain, /First step for tide-chart/);
  assert.match(plain, /^Skill vault: before deciding no skill applies/);

  const record = await recordOf(out, 'comb-preload', 't1');
  assert.ok(isRecord(record.preload), 'the record says which skill was preloaded');
  assert.equal(record.preload.skill, 'tide-chart');
  assert.ok(typeof record.preload.p_fit === 'number' && record.preload.p_fit >= 0.7);
  assert.ok(typeof record.preload.p_pick === 'number' && record.preload.p_pick >= 0.7);
  assert.deepEqual((await ledgerOf(out)).map((row) => row.decision), ['preload']);
});

test('an unsure pick leaves exactly comb-hook\'s output and is recorded as "no", not as a preload', async (t) => {
  const { out } = await runArms(t, { pick: 'tide-chart', p: 0.5, fits: 0.95 }, 't1', 'comb-hook,comb-preload');
  assert.equal(hookText(await transcriptOf(out, 'comb-preload', 't1')), hookText(await transcriptOf(out, 'comb-hook', 't1')));
  assert.equal((await recordOf(out, 'comb-preload', 't1')).preload, null);
  const rows = await ledgerOf(out);
  assert.deepEqual(rows.map((row) => row.decision), ['no']);
  assert.equal(rows[0]?.why, 'undecided_pick');
});

test('a null answer (no skill fits) leaves exactly comb-hook\'s output', async (t) => {
  const { out } = await runArms(t, { pick: 'tide-chart', p: 0.95, fits: 0.05 }, 't6', 'comb-hook,comb-preload');
  assert.equal(hookText(await transcriptOf(out, 'comb-preload', 't6')), hookText(await transcriptOf(out, 'comb-hook', 't6')));
  assert.equal((await recordOf(out, 'comb-preload', 't6')).preload, null);
  const rows = await ledgerOf(out);
  assert.deepEqual(rows.map((row) => row.decision), ['no']);
  assert.equal(rows[0]?.why, 'no_fit');
});

test('a TypeSafe error falls back to comb-hook\'s output and is recorded as an error with its reason, never as a "no"', async (t) => {
  const { out, model } = await runArms(t, { status: 500 }, 't1', 'comb-hook,comb-preload');
  assert.ok(model.seen.length > 0, 'the stand-in was reached');
  assert.equal(hookText(await transcriptOf(out, 'comb-preload', 't1')), hookText(await transcriptOf(out, 'comb-hook', 't1')));
  assert.equal((await recordOf(out, 'comb-preload', 't1')).preload, null);
  const rows = await ledgerOf(out);
  assert.deepEqual(rows.map((row) => row.decision), ['error']);
  assert.equal(rows[0]?.reason, 'http_500');
  assert.equal(rows[0]?.skill, null);
});

test('the other arms are unchanged: they never reach TypeSafe, carry no preload, and report no preload section', async (t) => {
  const { machine, out, model } = await runArms(t, { pick: 'tide-chart', p: 0.95, fits: 0.95 }, 't1,t6', 'native,comb,comb-hook,comb-preload');
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  for (const row of records.filter((record) => record.arm !== 'comb-preload')) assert.ok(!('preload' in row), `${String(row.arm)} has no preload field`);
  assert.equal(model.seen.length, 3, 'only the comb-preload hook asked TypeSafe: its canary turn and its two trials');
  for (const task of ['t1', 't6']) assert.doesNotMatch(hookText(await transcriptOf(out, 'comb-hook', task)), /Preloaded skill/);
  const body = reportJson(machine, out);
  for (const arm of ['native', 'comb', 'comb-hook']) assert.equal(armRow(body, arm).preload, null);
  assert.ok(isRecord(armRow(body, 'comb-preload').preload));
});

test('the report counts a preloaded target as the right skill, and a preload of another skill or on a no-target task as a wrong preload', async (t) => {
  const env = { FAKE_AGENT_MODE: 'not-surfaced' };
  const right = await runArms(t, { pick: 'tide-chart', p: 0.95, fits: 0.95 }, 't1', 'comb-hook,comb-preload', env);
  const rightBody = reportJson(right.machine, right.out);
  assert.deepEqual(rateOf(armRow(rightBody, 'comb-preload'), 'right_skill_loaded'), [1, 1], 'the preload counts as the right skill');
  assert.deepEqual(rateOf(armRow(rightBody, 'comb-hook'), 'right_skill_loaded'), [0, 1], 'comb-hook, which loaded nothing, does not');
  const preload = armRow(rightBody, 'comb-preload').preload;
  assert.ok(isRecord(preload) && isRecord(preload.preloaded));
  assert.deepEqual([preload.preloaded.k, preload.preloaded.n], [1, 1]);
  assert.equal(preload.wrong_preload, 0);
  assert.deepEqual(armRow(rightBody, 'comb-preload').miss_causes, { no_search: 0, not_surfaced: 0, surfaced_not_loaded: 0, wrong_load: 0 });

  const wrong = await runArms(t, { pick: 'jam-recipe', p: 0.95, fits: 0.95 }, 't1,t6', 'comb-preload', env);
  const wrongRow = armRow(reportJson(wrong.machine, wrong.out), 'comb-preload');
  assert.deepEqual(rateOf(wrongRow, 'right_skill_loaded'), [0, 1]);
  assert.deepEqual(rateOf(wrongRow, 'clean_miss'), [0, 1], 'a preload on a no-target task is not a clean miss');
  assert.ok(isRecord(wrongRow.preload));
  assert.equal(wrongRow.preload.wrong_preload, 2);
  assert.deepEqual(wrongRow.preload.decisions, { preload: 2, no: 0, error: 0 });
});

test('a canary answered from a preload with no tool load shows the arm\'s loads, so the arm runs', async (t) => {
  const machine = await machineFor(t);
  const canary = (await loadSuite(machine.suite)).skills[0]!.name;
  const { out } = await runArms(t, { pick: canary, p: 0.95, fits: 0.95 }, 't1', 'comb-preload', { FAKE_AGENT_NO_CANARY_LOAD: '1' });
  const shown = await fs.readFile(path.join(out, 'transcripts', 'comb-preload', 'canary.jsonl'), 'utf8');
  assert.match(hookText(shown), new RegExp(`^Preloaded skill: ${canary} `));
  assert.doesNotMatch(shown, /"tool_use"/, 'the canary made no tool call');
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && Array.isArray(manifest.arms));
  assert.ok(manifest.arms.filter(isRecord).some((arm) => arm.id === 'comb-preload' && arm.status === 'run'), JSON.stringify(manifest.arms));
});

test('without --typesafe-key-file comb-preload is not_run and names the flag, and on Codex it is not_run too', async (t) => {
  const machine = await machineFor(t);
  const doctor = bench(machine, ['doctor', '--json', ...flagsFor(machine)]);
  assert.equal(doctor.exit, 0, doctor.stderr);
  const body: unknown = JSON.parse(doctor.stdout);
  assert.ok(isRecord(body) && Array.isArray(body.hosts));
  for (const host of body.hosts.filter(isRecord)) {
    assert.ok(Array.isArray(host.arms));
    const arm = host.arms.filter(isRecord).find((entry) => entry.id === 'comb-preload');
    assert.ok(arm, `doctor lists comb-preload on ${String(host.id)}`);
    assert.equal(arm.ok, false);
    assert.match(String(arm.reason), host.id === 'claude' ? /comb-preload needs --typesafe-key-file/ : /Codex/);
  }
});

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { classifyEnding, minPlausibleTurnMs } from '../src/bench/outcome.js';
import { parseTranscript } from '../src/bench/transcript.js';
import { armRow, bench, flagsFor, hostArgs, jsonLines, machineFor, reportJson, type Machine } from './fixtures/bench-machine.js';
import { isRecord } from './fixtures/is-record.js';

const runArm = (machine: Machine, out: string, arm: string, env: NodeJS.ProcessEnv = {}, extra: string[] = []) =>
  bench(machine, ['run', '--host', 'claude', '--arms', arm, '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine), ...extra], env);

const causeNames = ['no_search', 'not_surfaced', 'surfaced_not_loaded', 'wrong_load'];

test('every miss on a task with a target carries one cause, derived the same way for every arm, and the report counts them per arm', async (t) => {
  const machine = await machineFor(t);
  const cases: Array<[string, string, NodeJS.ProcessEnv, string]> = [
    ['native', 'native-listed', { FAKE_AGENT_MODE: 'no-load' }, 'surfaced_not_loaded'],
    ['comb', 'comb-silent', {}, 'no_search'],
    ['comb', 'comb-searched', { FAKE_AGENT_MODE: 'search-only' }, 'surfaced_not_loaded'],
    ['comb', 'comb-empty', { FAKE_AGENT_MODE: 'not-surfaced' }, 'not_surfaced'],
    ['comb', 'comb-other', { FAKE_AGENT_MODE: 'wrong-load' }, 'wrong_load'],
  ];
  for (const [arm, name, env, cause] of cases) {
    const out = path.join(machine.scratch, name);
    const run = runArm(machine, out, arm, env);
    assert.equal(run.exit, 0, run.stdout + run.stderr);
    const rows = await jsonLines(path.join(out, 'records.jsonl'));
    assert.equal(rows.find((row) => row.task === 't1')?.miss_cause, cause, name);
    assert.equal(rows.find((row) => row.task === 't6')?.miss_cause, null, name);
    const row = armRow(reportJson(machine, out), arm);
    assert.ok(isRecord(row.miss_causes), name);
    assert.deepEqual(causeNames.map((key) => (isRecord(row.miss_causes) ? row.miss_causes[key] : undefined)), causeNames.map((key) => (key === cause ? 1 : 0)), name);
    const markdown = await fs.readFile(path.join(out, 'report.md'), 'utf8');
    assert.match(markdown, /Why the target was not loaded/, name);
    assert.match(markdown, new RegExp(`\\| ${arm} \\| ${causeNames.map((key) => (key === cause ? '1' : '0')).join(' \\| ')} \\|`), name);
  }
  const hit = path.join(machine.scratch, 'hit');
  assert.equal(runArm(machine, hit, 'native').exit, 0);
  const hitRows = await jsonLines(path.join(hit, 'records.jsonl'));
  assert.ok(hitRows.every((row) => row.miss_cause === null));
});

test('a file listing from Grep, Glob or the shell that names the target does not count as the arm showing it', async (t) => {
  const machine = await machineFor(t);
  const cases: Array<[string, string, string, string]> = [
    ['claude', 'grep-leak', 'leak-silent', 'no_search'],
    ['claude', 'not-surfaced-leak', 'leak-empty', 'not_surfaced'],
    ['codex', 'grep-leak', 'leak-codex-silent', 'no_search'],
    ['codex', 'not-surfaced-leak', 'leak-codex-empty', 'not_surfaced'],
  ];
  for (const [host, mode, name, cause] of cases) {
    const out = path.join(machine.scratch, name);
    const run = bench(machine, ['run', '--host', host, ...(host === 'codex' ? ['--model', 'stand-in'] : []), '--arms', 'comb', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine)], { FAKE_AGENT_MODE: mode });
    assert.equal(run.exit, 0, run.stdout + run.stderr);
    const rows = await jsonLines(path.join(out, 'records.jsonl'));
    const first = rows.find((row) => row.task === 't1');
    assert.deepEqual(first?.loaded, [], name);
    assert.equal(first?.miss_cause, cause, name);
    const transcript = await fs.readFile(path.join(out, 'transcripts', 'comb', 't1.1.jsonl'), 'utf8');
    assert.match(transcript, /tide-chart/, `${name}: the listing really did name the target`);
  }
});

test('the trial floor rejects only durations strictly below its boundary', () => {
  assert.equal(minPlausibleTurnMs, 1000);
  const parsed = { ...parseTranscript('claude', ''), ended: true, turns: 1 };
  for (const minTurnMs of [400, minPlausibleTurnMs]) {
    const classify = (durationMs: number) => classifyEnding({ timedOut: false, timeoutSeconds: 60, durationMs, minTurnMs, exit: 0, stderr: '', parsed, expectedMcp: [] });
    assert.equal(classify(minTurnMs - 1).errorClass, 'infrastructure');
    assert.match(classify(minTurnMs - 1).error ?? '', new RegExp(`below the ${minTurnMs} ms floor`));
    assert.equal(classify(minTurnMs).error, null);
  }
});

const slow = { FAKE_AGENT_LATENCY_MS: '500' };

test('a trial faster than any real model turn, or with no host turn, is an infrastructure error, and the floor is stated', async (t) => {
  const machine = await machineFor(t);
  const floor = ['--min-turn-ms', '400'];
  const ok = path.join(machine.scratch, 'ok');
  const fine = runArm(machine, ok, 'native', slow, floor);
  assert.equal(fine.exit, 0, fine.stdout + fine.stderr);
  assert.ok((await jsonLines(path.join(ok, 'records.jsonl'))).every((row) => row.error_class === null));
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(ok, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && manifest.min_turn_ms === 400);
  const body = reportJson(machine, ok);
  assert.equal(body.min_turn_ms, 400);
  assert.ok(Array.isArray(body.notes) && body.notes.some((note) => /400 ms/.test(String(note)) && /lowered/.test(String(note))));

  const fast = path.join(machine.scratch, 'fast');
  assert.equal(runArm(machine, fast, 'native', { FAKE_AGENT_LATENCY_MS: '2100', FAKE_AGENT_MODE: 'instant' }, ['--min-turn-ms', '2000']).exit, 0);
  const fastRows = await jsonLines(path.join(fast, 'records.jsonl'));
  assert.ok(fastRows.length === 2 && fastRows.every((row) => row.error_class === 'infrastructure' && /below the 2000 ms floor/.test(String(row.error))));
  const native = armRow(reportJson(machine, fast), 'native');
  assert.equal(native.infrastructure_errors, 2);
  assert.deepEqual([isRecord(native.right_skill_loaded) ? native.right_skill_loaded.n : null], [0]);

  const idle = path.join(machine.scratch, 'idle');
  assert.equal(runArm(machine, idle, 'native', { ...slow, FAKE_AGENT_MODE: 'no-turns' }, floor).exit, 0);
  const idleRows = await jsonLines(path.join(idle, 'records.jsonl'));
  assert.ok(idleRows.length === 2 && idleRows.every((row) => row.error_class === 'infrastructure' && /no host turn/.test(String(row.error))));

  const standard = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--out', path.join(machine.scratch, 'standard'), '--min-turn-ms', '60000', ...hostArgs(machine)]);
  assert.equal(standard.exit, 1);
  assert.match(standard.stderr, /below the 60000 ms floor/);
});

test('the report states the trials per task and, with more than one, how many tasks every trial agrees on', async (t) => {
  const machine = await machineFor(t);
  const noisy = path.join(machine.scratch, 'noisy');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '3', '--tasks', 't1,t6', '--out', noisy, ...flagsFor(machine)], { FAKE_AGENT_MODE: 'every-third-misses' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const body = reportJson(machine, noisy);
  assert.equal(body.trials_per_task, 3);
  const native = armRow(body, 'native');
  assert.deepEqual(native.agreement, { agreeing: 1, tasks: 2 });
  const markdown = await fs.readFile(path.join(noisy, 'report.md'), 'utf8');
  assert.match(markdown, /Trials per task: 3/);
  assert.match(markdown, /native: every trial agrees on 1 of 2 tasks \(50%\)/);

  const once = path.join(machine.scratch, 'once');
  assert.equal(runArm(machine, once, 'native').exit, 0);
  const single = reportJson(machine, once);
  assert.equal(single.trials_per_task, 1);
  assert.equal(armRow(single, 'native').agreement, null);
  assert.match(await fs.readFile(path.join(once, 'report.md'), 'utf8'), /one trial per task, so run-to-run noise is not measured/);
});

test('the report reports median tokens only when the host stream carries usage, and always lists what it does not measure', async (t) => {
  const machine = await machineFor(t);
  const plain = path.join(machine.scratch, 'plain');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,executor', '--trials', '1', '--tasks', 't1,t6', '--out', plain, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const body = reportJson(machine, plain);
  assert.equal(armRow(body, 'native').median_tokens, null);
  const markdown = await fs.readFile(path.join(plain, 'report.md'), 'utf8');
  assert.match(markdown, /\| native \|.*\| not reported by host \|/);
  assert.match(markdown, /## What this does not measure/);
  assert.match(markdown, /Task success: a load is not a correct answer/);
  assert.match(markdown, /Token cost: no price/);
  assert.match(markdown, /Hosts other than claude 2\.1\.334/);
  assert.match(markdown, /executor did not run: executor is not installed/);
  assert.ok(Array.isArray(body.does_not_measure) && body.does_not_measure.length === 4);

  const claude = path.join(machine.scratch, 'claude-usage');
  assert.equal(bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1,t6', '--out', claude, ...flagsFor(machine)], { FAKE_AGENT_USAGE: '1' }).exit, 0);
  assert.equal(armRow(reportJson(machine, claude), 'native').median_tokens, 9120);
  const claudeMarkdown = await fs.readFile(path.join(claude, 'report.md'), 'utf8');
  assert.match(claudeMarkdown, /\| native \|.*\| 9120 \|/);
  assert.match(claudeMarkdown, /Median tokens \(total incl\. cache\)/);
  assert.match(claudeMarkdown, /Tokens are shown only as the host's own total tokens incl\. cache/);

  const codex = path.join(machine.scratch, 'codex-usage');
  const codexRun = bench(machine, ['run', '--host', 'codex', '--model', 'stand-in', '--arms', 'native', '--trials', '1', '--tasks', 't1,t6', '--out', codex, ...flagsFor(machine)], { FAKE_AGENT_USAGE: '1' });
  assert.equal(codexRun.exit, 0, codexRun.stdout + codexRun.stderr);
  assert.equal(armRow(reportJson(machine, codex), 'native').median_tokens, 120);
});

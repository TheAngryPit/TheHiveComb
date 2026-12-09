import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { bench, exists, flagsFor, jsonLines, machineFor, type Machine } from './fixtures/bench-machine.js';
import { isRecord } from './fixtures/is-record.js';

const tasks = 't1,t2,t3,t4,t5,t6,t7';
const slow = { FAKE_AGENT_LATENCY_MS: '400' };

const keyOf = (row: Record<string, unknown>) => `${String(row.arm)}|${String(row.task)}|${String(row.trial)}`;
const peak = (rows: Record<string, unknown>[]) => Math.max(...rows.map((row) => Number(row.running)));

async function timedRun(machine: Machine, name: string, extra: string[]) {
  const out = path.join(machine.scratch, name);
  const running = path.join(machine.scratch, `running-${name}`);
  const started = Date.now();
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '2', '--tasks', tasks, '--out', out, ...flagsFor(machine), ...extra], { ...slow, FAKE_AGENT_RUNNING_DIR: running });
  const elapsed = Date.now() - started;
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  const log = (await jsonLines(machine.envLog)).filter((row) => !String(row.argv).includes('skill named'));
  return { out, run, elapsed, records, log };
}

test('--concurrency takes a whole number from 1 to 16 and defaults to 1', async (t) => {
  const machine = await machineFor(t);
  for (const bad of ['0', '17', '2.5', 'many', '-1']) {
    const run = bench(machine, ['run', '--host', 'claude', '--dry-run', '--concurrency', bad, ...flagsFor(machine)]);
    assert.equal(run.exit, 2, `${bad}: ${run.stdout}${run.stderr}`);
    assert.match(run.stderr, /--concurrency needs a whole number from 1 to 16/, bad);
  }
  for (const good of ['1', '4', '16']) assert.equal(bench(machine, ['run', '--host', 'claude', '--dry-run', '--concurrency', good, ...flagsFor(machine)]).exit, 0, good);
  const out = path.join(machine.scratch, 'default');
  assert.equal(bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine)]).exit, 0);
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest));
  assert.equal(manifest.concurrency, 1);
});

test('four at a time is faster than one at a time, never runs more than four, and records the same trials with the same keys', async (t) => {
  const serial = await timedRun(await machineFor(t), 'serial', []);
  const parallel = await timedRun(await machineFor(t), 'parallel', ['--concurrency', '4']);
  assert.equal(peak(serial.log), 1, 'one at a time means one running host');
  assert.ok(peak(parallel.log) >= 2 && peak(parallel.log) <= 4, `peak ${peak(parallel.log)}`);
  assert.ok(parallel.elapsed < serial.elapsed * 0.6, `${parallel.elapsed} ms against ${serial.elapsed} ms`);
  assert.equal(parallel.records.length, 14);
  assert.deepEqual(parallel.records.map(keyOf).sort(), serial.records.map(keyOf).sort());
  assert.equal(new Set(parallel.records.map(keyOf)).size, parallel.records.length, 'no trial is recorded twice');
  for (const row of parallel.records) assert.deepEqual(Object.keys(row), Object.keys(serial.records[0]!));
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(parallel.out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest));
  assert.equal(manifest.concurrency, 4);
  assert.notEqual(manifest.finished_at, null);
  for (const row of parallel.records) assert.ok(await exists(path.join(parallel.out, 'transcripts', 'native', `${String(row.task)}.${String(row.trial)}.jsonl`)));
});

test('progress lines count each trial once as it finishes, and the end line states every trial', async (t) => {
  const { run } = await timedRun(await machineFor(t), 'progress', ['--concurrency', '5']);
  const counts = run.stdout.split('\n').flatMap((line) => { const found = /^\[(\d+)\/(\d+)\] /.exec(line); return found ? [[Number(found[1]), Number(found[2])]] : []; });
  assert.equal(counts.length, 14);
  assert.ok(counts.every(([, total]) => total === 14));
  assert.deepEqual(counts.map(([done]) => done), Array.from({ length: 14 }, (_, index) => index + 1));
  assert.match(run.stdout, /14 of 14 trials recorded/);
  assert.match(run.stdout, /Next: thehivecomb bench report/);
});

test('--max-trials and resume still record each planned trial exactly once at concurrency 4', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'resume');
  const args = ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '2', '--tasks', 't1,t2,t3', '--concurrency', '4', '--out', out, ...flagsFor(machine)];
  const first = bench(machine, [...args, '--max-trials', '5'], slow);
  assert.equal(first.exit, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /Stopped early/);
  assert.equal((await jsonLines(path.join(out, 'records.jsonl'))).length, 5);
  const second = bench(machine, args, slow);
  assert.equal(second.exit, 0, second.stdout + second.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(records.length, 12);
  assert.equal(new Set(records.map(keyOf)).size, 12);
  assert.match(second.stdout, /12 of 12 trials recorded/);
});

test('a hook arm never has more than four trials in flight, the most one gateway answers hints for at once', async (t) => {
  const machine = await machineFor(t);
  const running = path.join(machine.scratch, 'running');
  const out = path.join(machine.scratch, 'hook');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'comb-hook', '--trials', '2', '--tasks', tasks, '--concurrency', '8', '--out', out, ...flagsFor(machine)], { ...slow, FAKE_AGENT_RUNNING_DIR: running });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const log = (await jsonLines(machine.envLog)).filter((row) => !String(row.argv).includes('skill named'));
  assert.equal(log.length, 14);
  assert.ok(peak(log) >= 3 && peak(log) <= 4, `peak ${peak(log)}`);
});

const waitFor = async (check: () => Promise<boolean>) => {
  for (let attempt = 0; attempt < 400; attempt += 1) { if (await check()) return; await new Promise((resolve) => setTimeout(resolve, 50)); }
  assert.fail('timed out waiting');
};

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  test(`${signal} at concurrency 4 stops every host, waits for them, and leaves no temp folder`, async (t) => {
    const machine = await machineFor(t);
    const out = path.join(machine.scratch, `signal-${signal}`);
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src/cli.js'), 'bench', 'run', '--host', 'claude', '--arms', 'native,comb', '--trials', '2', '--tasks', tasks, '--concurrency', '4', '--out', out, ...flagsFor(machine)], {
      cwd: machine.scratch, env: { ...machine.env, FAKE_AGENT_SLEEP_MS: '30000' }, stdio: 'ignore',
    });
    const closed = new Promise<number | null>((resolve) => child.once('close', (code) => resolve(code)));
    const trialRows = async () => (await jsonLines(machine.envLog)).filter((row) => !String(row.argv).includes('skill named'));
    await waitFor(async () => (await trialRows()).length >= 4);
    const rows = await trialRows();
    const homes = [...new Set(rows.map((row) => String(row.home)))];
    const runRoot = path.dirname(path.dirname(homes[0]!));
    assert.equal(await exists(runRoot), true);
    child.kill(signal);
    const code = await closed;
    assert.equal(code, signal === 'SIGINT' ? 130 : 143);
    for (const row of rows) assert.throws(() => process.kill(Number(row.pid), 0), `host ${String(row.pid)} is still running`);
    assert.equal(await exists(runRoot), false, 'the run root is gone, so every arm home and work folder is');
    assert.equal((await jsonLines(machine.envLog)).filter((row) => !String(row.argv).includes('skill named')).length, rows.length, 'no new trial started after the signal');
    assert.equal(await exists(path.join(out, 'records.jsonl')), false, 'a stopped trial leaves no record');
  });
}

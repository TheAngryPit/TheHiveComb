import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { bench, flagsFor, jsonLines, machineFor, type Machine } from './fixtures/bench-machine.js';
import { isRecord } from './fixtures/is-record.js';
import { fakeSystemOne } from './fixtures/system-one.js';

const keyText = `ts-jev-secret-${process.pid}-${Date.now()}`;

type Finished = { exit: number | null; stdout: string; stderr: string };

function benchAsync(machine: Machine, args: string[], env: NodeJS.ProcessEnv = {}): Promise<Finished> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src/cli.js'), 'bench', ...args], { cwd: machine.scratch, env: { ...machine.env, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.once('close', (code) => resolve({ exit: code, stdout, stderr }));
  });
}

async function keyFile(machine: Machine, mode = 0o600): Promise<string> {
  const file = path.join(machine.scratch, 'source', 'typesafe.key');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${keyText}\n`, { mode });
  await fs.chmod(file, mode);
  return file;
}

const files = async (dir: string): Promise<string[]> => (await Promise.all((await fs.readdir(dir, { withFileTypes: true })).map((entry) => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? files(full) : [full];
}))).flat();

const manifestOf = async (out: string) => {
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && Array.isArray(manifest.arms));
  return manifest.arms.filter(isRecord);
};

const armOfRow = (row: Record<string, unknown>) => path.basename(path.dirname(String(row.home)));
const trialRows = async (machine: Machine) => (await jsonLines(machine.envLog)).filter((row) => !String(row.argv).includes('skill named'));
const hookText = (transcript: string): string => transcript.split('\n').filter(Boolean).flatMap((line): string[] => {
  const event: unknown = JSON.parse(line);
  return isRecord(event) && event.subtype === 'hook_response' ? [String(event.output)] : [];
}).join('\n');

test('without --typesafe-key-file the comb-jev arm is not_run and says which flag it needs, and --arms all includes it', async (t) => {
  const machine = await machineFor(t);
  const doctor = bench(machine, ['doctor', '--json', '--host', 'claude', ...flagsFor(machine)]);
  assert.equal(doctor.exit, 0, doctor.stderr);
  const body: unknown = JSON.parse(doctor.stdout);
  assert.ok(isRecord(body) && Array.isArray(body.hosts));
  const host: unknown = body.hosts[0];
  assert.ok(isRecord(host) && Array.isArray(host.arms));
  const jev = host.arms.filter(isRecord).find((arm) => arm.id === 'comb-jev');
  assert.ok(jev, 'doctor lists comb-jev');
  assert.equal(jev.ok, false);
  assert.match(String(jev.reason), /--typesafe-key-file/);

  const dry = bench(machine, ['run', '--host', 'claude', '--arms', 'all', '--dry-run', '--json', ...flagsFor(machine)]);
  assert.equal(dry.exit, 0, dry.stderr);
  const plan: unknown = JSON.parse(dry.stdout);
  assert.ok(isRecord(plan) && Array.isArray(plan.arms));
  assert.ok(plan.arms.filter(isRecord).some((arm) => arm.id === 'comb-jev' && arm.status === 'not_run' && /--typesafe-key-file/.test(String(arm.reason))));

  const out = path.join(machine.scratch, 'without-key');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb-jev', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const arms = await manifestOf(out);
  assert.ok(arms.some((arm) => arm.id === 'comb-jev' && arm.status === 'not_run' && /--typesafe-key-file/.test(String(arm.reason))));
  assert.ok(arms.some((arm) => arm.id === 'native' && arm.status === 'run'));
});

test('a key file that is not there makes comb-jev not_run with the path named and nothing read from it', async (t) => {
  const machine = await machineFor(t);
  const missing = path.join(machine.scratch, 'no-such-key');
  const out = path.join(machine.scratch, 'missing-key');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb-jev', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine, ['--typesafe-key-file', missing])]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const jev = (await manifestOf(out)).find((arm) => arm.id === 'comb-jev');
  assert.equal(jev?.status, 'not_run');
  assert.ok(String(jev?.reason).includes(missing), String(jev?.reason));
});

test('comb-jev runs the comb-hook arm with the gateway hint answered by TypeSafe Jev, from a private copy of the key that nothing prints or records', async (t) => {
  const machine = await machineFor(t);
  const model = await fakeSystemOne({ pick: 'tide-chart' });
  t.after(() => model.close());
  const source = await keyFile(machine, 0o644);
  const out = path.join(machine.scratch, 'jev');
  const run = await benchAsync(machine, ['run', '--host', 'claude', '--arms', 'comb-hook,comb-jev', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine, ['--typesafe-key-file', source, '--typesafe-base-url', model.url])], { FAKE_AGENT_RUN_HOOK: '1' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);

  const records = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(records.filter((row) => row.arm === 'comb-jev').length, 2);
  assert.ok(records.filter((row) => row.arm === 'comb-jev').every((row) => row.hook_fired === true));
  assert.ok(model.seen.length > 0, 'the hint reached the TypeSafe stand-in');
  assert.ok(model.seen.every((request) => request.auth === `Bearer ${keyText}`), 'every request carried the key');
  assert.ok(model.seen.every((request) => request.body.model === 'jev-latest'), 'and asked for jev-latest');

  const rows = await trialRows(machine);
  const jevRows = rows.filter((row) => armOfRow(row) === 'comb-jev');
  const hookRows = rows.filter((row) => armOfRow(row) === 'comb-hook');
  assert.equal(jevRows.length, 2);
  assert.ok(hookRows.every((row) => row.hint === null), 'comb-hook has no hint config');
  for (const row of jevRows) {
    const hint = row.hint;
    assert.ok(isRecord(hint));
    assert.equal(hint.provider, 'typesafe');
    assert.equal(hint.model, 'jev-latest');
    assert.equal(hint.base_url, model.url);
    assert.equal(hint.key_mode, 0o600);
    assert.equal(hint.key_sha, createHash('sha256').update(`${keyText}\n`).digest('hex'), 'the copy holds the same key');
    const copy = String(hint.key_file);
    assert.notEqual(copy, source);
    assert.ok(copy.startsWith(path.dirname(path.dirname(String(row.home)))), 'the copy sits in the arm area of the run root');
    const settings: unknown = JSON.parse(String(row.settings));
    assert.ok(isRecord(settings) && isRecord(settings.permissions) && Array.isArray(settings.permissions.deny));
    assert.ok(settings.permissions.deny.includes(`Read(/${copy})`), 'the arm itself may not read its key copy');
  }

  const transcript = async (arm: string) => fs.readFile(path.join(out, 'transcripts', arm, 't1.1.jsonl'), 'utf8');
  assert.match(hookText(await transcript('comb-jev')), /tide-chart/, 'the hook printed the hint the gateway got from Jev');
  assert.doesNotMatch(hookText(await transcript('comb-hook')), /tide-chart/, 'comb-hook keeps the fixed reminder');

  const everything = [run.stdout, run.stderr, ...(await Promise.all([...await files(out), machine.envLog, machine.claudeLog, machine.homeLog].map((file) => fs.readFile(file, 'utf8').catch(() => ''))))];
  assert.ok(everything.every((text) => !text.includes(keyText)), 'the key text is in no output, record, transcript, manifest or log');
});

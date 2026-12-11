import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { detectLoads, parseTranscript } from '../src/bench/transcript.js';
import type { Skill } from '../src/bench/types.js';
import { isRecord } from './fixtures/is-record.js';
import { bench, exists, flagsFor, jsonLines, machineFor, skillDefs, type Machine } from './fixtures/bench-machine.js';

const homeOf = (machine: Machine) => path.join(machine.scratch, 'real-home');
const withHome = (machine: Machine, env: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ HOME: homeOf(machine), ...env });
const installed = (machine: Machine, extra: string[] = []) => ['--executor-bin', machine.executorBin, ...extra];

function doctorExecutor(machine: Machine, extra: string[] = [], env: NodeJS.ProcessEnv = {}, host = 'claude'): Record<string, unknown> {
  const run = bench(machine, ['doctor', '--json', '--host', host, '--suite', machine.suite, ...machine.hostFlags, ...extra], withHome(machine, env));
  assert.equal(run.exit, 0, run.stderr);
  const body: unknown = JSON.parse(run.stdout);
  assert.ok(isRecord(body) && Array.isArray(body.hosts));
  const entry = body.hosts[0];
  assert.ok(isRecord(entry) && Array.isArray(entry.arms));
  const arm = entry.arms.filter(isRecord).find((row) => row.id === 'executor');
  assert.ok(arm);
  return arm;
}

function runExecutor(machine: Machine, name: string, env: NodeJS.ProcessEnv = {}) {
  const out = path.join(machine.scratch, name);
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'executor', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine, installed(machine))], withHome(machine, env));
  return { run, out };
}

test('doctor says Executor is not installed and gives the vendor install command', async (t) => {
  const machine = await machineFor(t);
  const arm = doctorExecutor(machine);
  assert.equal(arm.ok, false);
  assert.equal(arm.reason, 'executor is not installed');
  assert.equal(arm.install, 'npm i -g executor@beta');
  const text = bench(machine, ['doctor', '--host', 'claude', '--suite', machine.suite, ...machine.hostFlags]);
  assert.match(text.stdout, /executor\s+not_run: executor is not installed\n\s+to enable it: npm i -g executor@beta/);
  assert.equal(await exists(machine.executorLog), false);
});

test('doctor says Executor is signed out when whoami fails', async (t) => {
  const machine = await machineFor(t);
  const arm = doctorExecutor(machine, installed(machine), { FAKE_EXECUTOR_SIGNED_OUT: '1' });
  assert.equal(arm.ok, false);
  assert.match(String(arm.reason), /^executor is not signed in: .*executor login/);
  assert.equal(arm.install, 'executor login');
  const rows = await jsonLines(machine.executorLog);
  assert.deepEqual(rows.map((row) => row.argv), [['whoami']]);
});

test('Executor is unavailable until its app serves exactly the bench suite, and the report names what differs', async (t) => {
  const machine = await machineFor(t);
  const arm = doctorExecutor(machine, installed(machine), { FAKE_EXECUTOR_OMIT: 'kite-repair', FAKE_EXECUTOR_EXTRA: 'ghost-skill,phantom-skill' });
  assert.equal(arm.ok, false);
  const reason = String(arm.reason);
  assert.match(reason, /Executor app theangryskills-vault does not serve the bench suite's skills/);
  assert.match(reason, /Missing from Executor \(1\): kite-repair\./);
  assert.match(reason, /Extra in Executor \(2\): ghost-skill, phantom-skill\./);
  assert.match(reason, /never deploys/);
  const text = bench(machine, ['doctor', '--host', 'claude', '--suite', machine.suite, ...machine.hostFlags, ...installed(machine)], { FAKE_EXECUTOR_OMIT: 'kite-repair' });
  assert.match(text.stdout, /executor\s+not_run: Executor app theangryskills-vault does not serve/);
});

test('Executor is available when its app serves the same skills, asked by name with the app flag', async (t) => {
  const machine = await machineFor(t);
  const ok = doctorExecutor(machine, installed(machine));
  assert.equal(ok.ok, true);
  const rows = await jsonLines(machine.executorLog);
  assert.deepEqual(rows.map((row) => row.argv), [['whoami'], ['skills', '--app', 'theangryskills-vault'], ['skills']]);
  assert.ok(rows.every((row) => row.home === homeOf(machine)), 'the sign-in lives under the real HOME, so the probes use it');

  const elsewhere = doctorExecutor(machine, installed(machine), { FAKE_EXECUTOR_APP: 'bench-suite' });
  assert.equal(elsewhere.ok, false);
  assert.match(String(elsewhere.reason), /could not list the skills of the Executor app theangryskills-vault/);
  const named = doctorExecutor(machine, installed(machine, ['--executor-app', 'bench-suite']), { FAKE_EXECUTOR_APP: 'bench-suite' });
  assert.equal(named.ok, true);

  const bad = bench(machine, ['run', '--host', 'claude', '--dry-run', '--executor-app', 'Not A Slug', ...flagsFor(machine)]);
  assert.equal(bad.exit, 2);
  assert.match(bad.stderr, /--executor-app takes a lowercase app slug/);
});

test('Executor is unfair while its sign-in shows the model skills from other apps, and the reason names them and the way out', async (t) => {
  const machine = await machineFor(t);
  const arm = doctorExecutor(machine, installed(machine), { FAKE_EXECUTOR_OTHER_APPS: 'theangryskills-vault-old:4,google:2' });
  assert.equal(arm.ok, false);
  const reason = String(arm.reason);
  assert.match(reason, /shows the model 6 skills from other apps: google \(2\), theangryskills-vault-old \(4\)/);
  assert.match(reason, /--executor-home/);
});

test('--executor-home runs every Executor call, the MCP server included, under that sign-in', async (t) => {
  const machine = await machineFor(t);
  const benchHome = path.join(machine.scratch, 'bench-signin');
  await fs.mkdir(benchHome, { recursive: true });
  const ok = doctorExecutor(machine, installed(machine, ['--executor-home', benchHome]));
  assert.equal(ok.ok, true);
  const rows = await jsonLines(machine.executorLog);
  assert.ok(rows.length >= 3 && rows.every((row) => row.home === benchHome), 'every probe uses the bench sign-in');
  const out = path.join(machine.scratch, 'home-run');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'executor', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine, installed(machine, ['--executor-home', benchHome]))], withHome(machine));
  assert.equal(run.exit, 0, run.stderr);
  const registration = (await fs.readFile(machine.claudeLog, 'utf8')).split('\n').filter((line) => line.includes('"mcp"') && line.includes('"executor"'));
  assert.ok(registration.some((line) => line.includes(`HOME=${benchHome}`)), 'the registered server carries the bench HOME');
});

test('Executor runs on Claude Code only, because Codex cannot keep its call and execute tools off', async (t) => {
  const machine = await machineFor(t);
  const arm = doctorExecutor(machine, installed(machine), {}, 'codex');
  assert.equal(arm.ok, false);
  assert.match(String(arm.reason), /Claude Code only/);
});

test('a dry run leaves an unfair Executor out of the plan and says why', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'dry');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,executor', '--trials', '1', '--dry-run', '--out', out, ...flagsFor(machine, installed(machine))], { FAKE_EXECUTOR_OMIT: 'kite-repair' });
  assert.equal(run.exit, 0, run.stderr);
  assert.match(run.stdout, /executor \(not_run: Executor app theangryskills-vault does not serve the bench suite's skills\. Missing from Executor \(1\): kite-repair\./);
  assert.match(run.stdout, /Host calls   7 \(7 tasks x 1 arms x 1 trials\)/);
  const fair = bench(machine, ['run', '--host', 'claude', '--arms', 'native,executor', '--trials', '1', '--dry-run', '--out', out, ...flagsFor(machine, installed(machine))]);
  assert.match(fair.stdout, /Host calls   14 \(7 tasks x 2 arms x 1 trials\)/);
});

test('an unfair Executor is not_run in a real run, nothing is registered for it and the other arms still run', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'unfair');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,executor', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine, installed(machine))], { FAKE_EXECUTOR_EXTRA: 'ghost-skill' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  assert.deepEqual([...new Set(records.map((row) => row.arm))], ['native']);
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && Array.isArray(manifest.arms));
  const executor = manifest.arms.filter(isRecord).find((arm) => arm.id === 'executor');
  assert.equal(executor?.status, 'not_run');
  assert.match(String(executor?.reason), /Extra in Executor \(1\): ghost-skill\./);
  assert.ok(!(await fs.readFile(machine.claudeLog, 'utf8')).includes('"executor"'));
  const report = bench(machine, ['report', out]);
  assert.match(report.stdout, /executor did not run: Executor app theangryskills-vault does not serve/);
});

test('the Executor arm serves its own MCP server with only Executor\'s own framing, keeps its call tools off and shows loads', async (t) => {
  const machine = await machineFor(t);
  const { run, out } = runExecutor(machine, 'run');
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  const byTask = new Map(records.map((row) => [String(row.task), row]));
  assert.equal(records.length, 2);
  assert.deepEqual(byTask.get('t1')?.loaded, ['tide-chart']);
  assert.equal(byTask.get('t1')?.miss_cause, null);
  assert.equal(byTask.get('t1')?.error, null);
  assert.deepEqual(byTask.get('t6')?.loaded, []);
  assert.ok(Number(byTask.get('t1')?.tool_calls) >= 1);
  assert.ok(await exists(path.join(out, 'transcripts', 'executor', 'canary.jsonl')), 'the canary ran for the arm');
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && Array.isArray(manifest.arms));
  assert.equal(manifest.arms.filter(isRecord).find((arm) => arm.id === 'executor')?.status, 'run');

  const registration = (await fs.readFile(machine.claudeLog, 'utf8')).split('\n').filter((line) => line.includes('"executor"') && line.includes('"mcp"')).map((line): unknown => JSON.parse(line));
  assert.equal(registration.length, 1);
  const argv = registration[0];
  assert.ok(Array.isArray(argv));
  assert.deepEqual(argv.slice(argv.indexOf('--') + 1), [machine.executorBin, 'mcp']);
  assert.ok(argv.includes(`HOME=${homeOf(machine)}`), 'Executor keeps its sign-in under the real HOME');
  assert.ok(argv.includes('user') && argv.includes('executor'));

  const armRows = (await jsonLines(machine.envLog)).filter((row) => String(row.config).includes(`${path.sep}executor${path.sep}`));
  assert.ok(armRows.length >= 3);
  for (const row of armRows) {
    assert.equal(row.instruction, null, 'no instruction file: the arm is steered by Executor\'s own server instructions only');
    assert.ok(String(row.home).includes('thehivecomb-bench-arms-'), 'the host itself keeps the isolated HOME');
  }
  const trialCalls = (await jsonLines(machine.homeLog)).filter((row) => Array.isArray(row.argv) && row.argv.includes('-p') && String(row.home).includes(`${path.sep}executor${path.sep}`));
  assert.equal(trialCalls.length, 3);
  for (const call of trialCalls) {
    const argvOf = Array.isArray(call.argv) ? call.argv.map(String) : [];
    const allowed = (argvOf[argvOf.indexOf('--allowedTools') + 1] ?? '').split(',');
    const blocked = (argvOf[argvOf.indexOf('--disallowedTools') + 1] ?? '').split(',');
    assert.ok(allowed.includes('mcp__executor'));
    for (const tool of ['call', 'execute', 'resume']) assert.ok(blocked.includes(`mcp__executor__${tool}`), tool);
    assert.ok(blocked.includes('Bash'));
  }
});

test('when the Executor arm ran, the report says in plain words how its setup differs from the comb arms, and only then', async (t) => {
  const machine = await machineFor(t);
  const { run, out } = runExecutor(machine, 'caveats');
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const report = bench(machine, ['report', out, '--json']);
  assert.equal(report.exit, 0, report.stderr);
  const body: unknown = JSON.parse(report.stdout);
  assert.ok(isRecord(body) && Array.isArray(body.does_not_measure));
  const lines = body.does_not_measure.map(String);
  assert.equal(lines.length, 4, lines.join('\n'));
  const caveat = lines.find((line) => /^Executor setup:/.test(line));
  assert.ok(caveat, lines.join('\n'));
  assert.match(caveat, /Claude Code defers Executor's skills and describe tools behind tool search/);
  assert.match(caveat, /comb arms' tools load upfront \(anthropic\/alwaysLoad\)/);
  assert.match(caveat, /blocks Executor's call, execute and resume tools, which Executor's built-in skills point agents at/);
  assert.match(await fs.readFile(path.join(out, 'report.md'), 'utf8'), /## What this does not measure\n\n(?:- .*\n)*- Executor setup: /);

  const plain = path.join(machine.scratch, 'no-executor');
  assert.equal(bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--out', plain, ...flagsFor(machine)], withHome(machine)).exit, 0);
  const without = bench(machine, ['report', plain, '--json']);
  const plainBody: unknown = JSON.parse(without.stdout);
  assert.ok(isRecord(plainBody) && Array.isArray(plainBody.does_not_measure));
  assert.ok(!plainBody.does_not_measure.some((line) => /Executor/.test(String(line))), 'no Executor line when the arm did not run');
});

test('every miss on the Executor arm carries the cause the same rules give the other arms', async (t) => {
  const machine = await machineFor(t);
  const cause = async (mode: string) => {
    const { run, out } = runExecutor(machine, `mode-${mode}`, { FAKE_AGENT_MODE: mode });
    assert.equal(run.exit, 0, run.stdout + run.stderr);
    const rows = await jsonLines(path.join(out, 'records.jsonl'));
    const first = rows.find((row) => row.task === 't1');
    return [first?.loaded, first?.miss_cause];
  };
  assert.deepEqual(await cause('no-load'), [[], 'no_search']);
  assert.deepEqual(await cause('not-surfaced'), [[], 'not_surfaced']);
  assert.deepEqual(await cause('search-only'), [[], 'surfaced_not_loaded']);
  assert.deepEqual(await cause('wrong-load'), [['kite-repair'], 'wrong_load']);
});

test('a load through Executor is read from the stream the way Executor really returns it', () => {
  const skills: Skill[] = skillDefs.map(([name, description]) => ({ name, description, body: `# ${name}\n\n1. First step for ${name}.\n2. Second step for ${name}.`, dir: '/x' }));
  const target = skills[0]!;
  const app = { id: 'app_x', name: 'TheAngrySkills vault', slug: 'theangryskills-vault' };
  const loadText = JSON.stringify({ name: target.name, description: target.description, revision: 'a'.repeat(64), app, version: 'dpl_x', deployment: 'dpl_x', file: 'SKILL.md', content: `---\nname: ${target.name}\ndescription: ${JSON.stringify(target.description)}\n---\n\n${target.body}\n`, files: [] });
  const listText = JSON.stringify({ skills: skills.map((skill) => ({ name: skill.name, description: skill.description, app, version: 'dpl_x', revision: 'a'.repeat(64) })) });
  const stream = (calls: Array<{ input: Record<string, unknown>; text: string }>) => [
    { type: 'system', subtype: 'init', model: 'm', mcp_servers: [{ name: 'executor', status: 'connected' }] },
    ...calls.flatMap((call, index) => [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${index}`, name: 'mcp__executor__skills', input: call.input }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${index}`, content: [{ type: 'text', text: call.text }] }] } },
    ]),
    { type: 'result', subtype: 'success', is_error: false, result: 'done' },
  ].map((row) => JSON.stringify(row)).join('\n');
  const listed = parseTranscript('claude', stream([{ input: { app: app.slug }, text: listText }]));
  assert.deepEqual(listed.calls, ['mcp__executor__skills']);
  assert.deepEqual(detectLoads(listed.outputs, skills), []);
  const loaded = parseTranscript('claude', stream([{ input: { app: app.slug }, text: listText }, { input: { app: app.slug, name: target.name }, text: loadText }]));
  assert.deepEqual(detectLoads(loaded.outputs, skills), [target.name]);
});

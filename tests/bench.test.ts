import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { skillrouterInstruction } from '../src/bench/arms.js';
import { loadSuite, shippedSuiteDir, suiteProblems } from '../src/bench/suite.js';
import { formatRate, median, rate, separated } from '../src/bench/stats.js';
import { detectLoads, parseTranscript } from '../src/bench/transcript.js';
import type { Skill } from '../src/bench/types.js';
import { fakeClaudeSource } from './fixtures/fake-claude.js';
import { fakeCodexSource } from './fixtures/fake-codex.js';
import { isRecord } from './fixtures/is-record.js';

const skillDefs: Array<[string, string, string]> = [
  ['tide-chart', 'Compile tide charts and harbor schedules for coastal sailing trips.', 'Compile a tide chart for the harbor schedules on our sailing trip.'],
  ['jam-recipe', 'Cook strawberry jam from fresh fruit with exact sugar ratios.', 'Cook strawberry jam from fresh fruit and get the sugar ratios right.'],
  ['kite-repair', 'Repair torn kite fabric and replace broken spars.', 'My kite fabric is torn and the spars are broken, so repair it.'],
  ['chess-opening', 'Study chess opening theory and prepare repertoire lines.', 'Prepare my chess repertoire lines and study opening theory.'],
  ['bee-inspection', 'Inspect beehive frames for brood health and queen activity.', 'Inspect the beehive frames and check brood health and queen activity.'],
];

type Machine = { scratch: string; bin: string; suite: string; env: NodeJS.ProcessEnv; hostFlags: string[]; claudeLog: string; envLog: string; homeLog: string };

async function writeSuite(dir: string): Promise<void> {
  for (const [name, description] of skillDefs) {
    await fs.mkdir(path.join(dir, 'skills', name), { recursive: true });
    await fs.writeFile(path.join(dir, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${name}\n\n1. First step for ${name}.\n2. Second step for ${name}.\n`);
  }
  const rows = [
    { id: 'd1', prompt: skillDefs[0]![2], target: 'tide-chart', split: 'dev' },
    { id: 'd2', prompt: 'Tell me a joke about penguins.', target: null, split: 'dev' },
    ...skillDefs.map(([name, , prompt], index) => ({ id: `t${index + 1}`, prompt, target: name, split: 'test' })),
    { id: 't6', prompt: 'What is the capital of Peru?', target: null, split: 'test' },
    { id: 't7', prompt: 'Name a color between red and blue.', target: null, split: 'test' },
  ];
  await fs.writeFile(path.join(dir, 'tasks.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
}

async function machineFor(t: TestContext): Promise<Machine> {
  const scratch = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bench-')));
  const bin = path.join(scratch, 'bin');
  await fs.mkdir(bin, { recursive: true });
  await fs.writeFile(path.join(bin, 'claude'), fakeClaudeSource(process.execPath), { mode: 0o700 });
  await fs.writeFile(path.join(bin, 'codex'), fakeCodexSource(process.execPath), { mode: 0o700 });
  await fs.writeFile(path.join(bin, 'skill-router'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const suite = path.join(scratch, 'suite');
  await writeSuite(suite);
  const claudeLog = path.join(scratch, 'claude.log');
  const envLog = path.join(scratch, 'env.log');
  const homeLog = path.join(scratch, 'home.log');
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  return {
    scratch, bin, suite, claudeLog, envLog, homeLog,
    env: { PATH: `${bin}:/usr/bin:/bin`, TMPDIR: os.tmpdir(), CLAUDE_CODE_OAUTH_TOKEN: 'stand-in', OPENAI_API_KEY: 'stand-in', SECRET_SENTINEL: 'must-not-reach-the-host', FAKE_CLAUDE_LOG: claudeLog, FAKE_AGENT_ENV_LOG: envLog, FAKE_CLAUDE_HOME_LOG: homeLog, THEHIVECOMB_BENCH_ENV: 'FAKE_CLAUDE_LOG,FAKE_AGENT_ENV_LOG,FAKE_CLAUDE_HOME_LOG,FAKE_AGENT_MODE,FAKE_AGENT_FAIL,FAKE_AGENT_SLEEP_MS,FAKE_AGENT_MCP_STATUS,FAKE_AGENT_BLIND,FAKE_AGENT_NO_MODEL' },
    hostFlags: ['--claude-bin', path.join(bin, 'claude'), '--codex-bin', path.join(bin, 'codex'), '--skillrouter-bin', '/nonexistent/skill-router', '--executor-bin', '/nonexistent/executor'],
  };
}

function bench(machine: Machine, args: string[], env: NodeJS.ProcessEnv = {}) {
  const child = spawnSync(process.execPath, [path.join(import.meta.dirname, '../src/cli.js'), 'bench', ...args], { cwd: machine.scratch, encoding: 'utf8', timeout: 240_000, env: { ...machine.env, ...env } });
  return { exit: child.status, stdout: child.stdout, stderr: child.stderr };
}

const flagsFor = (machine: Machine, extra: string[] = []) => [...machine.hostFlags, '--suite', machine.suite, ...extra];

async function jsonLines(file: string): Promise<Record<string, unknown>[]> {
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  return text.split('\n').filter(Boolean).map((line) => { const row: unknown = JSON.parse(line); assert.ok(isRecord(row)); return row; });
}

const exists = (file: string) => fs.stat(file).then(() => true, () => false);

test('the shipped suite follows the rules it was pre-registered under', async () => {
  const suite = await loadSuite(shippedSuiteDir());
  assert.deepEqual(suiteProblems(suite), []);
  const test = suite.tasks.filter((task) => task.split === 'test');
  assert.ok(suite.skills.length >= 40 && suite.skills.length <= 60);
  assert.ok(suite.tasks.filter((task) => task.target === null).length / suite.tasks.length >= 0.25);
  assert.ok(test.filter((task) => task.target === null).length / test.length >= 0.25);
  assert.ok(test.length > 0 && suite.tasks.some((task) => task.split === 'dev'));
  for (const skill of suite.skills) assert.match(await fs.readFile(path.join(skill.dir, 'SKILL.md'), 'utf8'), /^---\nname: /);
});

test('suite check reports a suite whose prompts give the answer away', async (t) => {
  const machine = await machineFor(t);
  const ok = bench(machine, ['suite', '--suite', machine.suite]);
  assert.match(ok.stderr, /v1 needs 40 to 60/);
  assert.equal(ok.exit, 1);
  const shipped = bench(machine, ['suite']);
  assert.equal(shipped.exit, 0, shipped.stderr);
  await fs.appendFile(path.join(machine.suite, 'tasks.jsonl'), JSON.stringify({ id: 'leak', prompt: 'Please use the tide-chart skill', target: 'tide-chart', split: 'test' }) + '\n');
  const leaky = bench(machine, ['suite', '--suite', machine.suite]);
  assert.match(leaky.stderr, /task leak mentions skills/);
  assert.match(leaky.stderr, /contains the skill name tide-chart/);
});

test('Wilson intervals match the textbook values and separate only when they do not overlap', () => {
  const half = rate(5, 10);
  assert.ok(Math.abs(half.lo! - 0.2366) < 0.001 && Math.abs(half.hi! - 0.7634) < 0.001);
  const none = rate(0, 10);
  assert.equal(none.lo, 0);
  assert.ok(Math.abs(none.hi! - 0.2775) < 0.001);
  assert.equal(formatRate(rate(0, 0)), 'n/a');
  assert.match(formatRate(rate(3, 4)), /^3\/4 \(75%\) \[/);
  assert.equal(separated(rate(0, 20), rate(20, 20)), true);
  assert.equal(separated(rate(9, 20), rate(11, 20)), false);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
});

test('a skill counts as loaded only when a tool returned its body', () => {
  const skills: Skill[] = skillDefs.map(([name, description]) => ({ name, description, body: `# ${name}\n\n1. First step for ${name}.\n2. Second step for ${name}.`, dir: '/x' }));
  const body = skills[0]!.body;
  assert.deepEqual(detectLoads(['The tide-chart skill looks right.', skills[0]!.description], skills), []);
  assert.deepEqual(detectLoads([body], skills), ['tide-chart']);
  const numbered = body.split('\n').map((line, index) => `${String(index + 1).padStart(6)}→${line}`).join('\n');
  assert.deepEqual(detectLoads([numbered], skills), ['tide-chart']);
  assert.deepEqual(detectLoads([JSON.stringify({ status: 'ok', body })], skills), ['tide-chart']);
  assert.deepEqual(detectLoads([JSON.stringify(JSON.stringify({ body }))], skills), ['tide-chart']);
  assert.deepEqual(detectLoads([skills[2]!.body, skills[1]!.body, skills[2]!.body], skills), ['kite-repair', 'jam-recipe']);
  const claude = [
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'tide-chart' } }, { type: 'text', text: 'one' }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'Launching skill' }, { type: 'text', text: body }] } },
    { type: 'result', result: 'done', is_error: false },
  ].map((row) => JSON.stringify(row)).join('\n');
  const parsed = parseTranscript('claude', claude);
  assert.equal(parsed.toolCalls, 1);
  assert.equal(parsed.answer, 'done');
  assert.deepEqual(detectLoads(parsed.outputs, skills), ['tide-chart']);
  const codex = JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: body } });
  assert.deepEqual(detectLoads(parseTranscript('codex', codex).outputs, skills), ['tide-chart']);
});

test('doctor says which arms can run here and why the others cannot', async (t) => {
  const machine = await machineFor(t);
  const run = bench(machine, ['doctor', '--json', '--host', 'claude', ...machine.hostFlags]);
  assert.equal(run.exit, 0, run.stderr);
  const body: unknown = JSON.parse(run.stdout);
  assert.ok(isRecord(body) && Array.isArray(body.hosts));
  const host = body.hosts[0];
  assert.ok(isRecord(host) && Array.isArray(host.arms));
  const arms = new Map(host.arms.filter(isRecord).map((arm) => [String(arm.id), arm]));
  for (const id of ['native', 'native-index', 'comb', 'comb-hook']) assert.equal(arms.get(id)?.ok, true, id);
  assert.equal(arms.get('executor')?.ok, false);
  assert.match(String(arms.get('executor')?.reason), /skills-tool path not built/);
  assert.equal(arms.get('skillrouter')?.ok, false);
  assert.equal(arms.get('skillrouter')?.install, 'npm i -g @originkit/skillrouter');
  assert.deepEqual(isRecord(host.auth) ? host.auth.ok : null, true);
  const codex = bench(machine, ['doctor', '--json', '--host', 'codex', ...machine.hostFlags]);
  const codexHost: unknown = JSON.parse(codex.stdout);
  assert.ok(isRecord(codexHost) && Array.isArray(codexHost.hosts));
  const hook: unknown = codexHost.hosts[0];
  assert.ok(isRecord(hook) && Array.isArray(hook.arms));
  const codexHook = hook.arms.filter(isRecord).find((arm) => arm.id === 'comb-hook');
  assert.equal(codexHook?.ok, false);
  assert.match(String(codexHook?.reason), /\/hooks/);
  const text = bench(machine, ['doctor', '--host', 'claude', ...machine.hostFlags]);
  assert.match(text.stdout, /executor\s+not_run: skills-tool path not built/);
});

test('a dry run prints the plan and the number of host calls and writes nothing', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'dry');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb,comb-hook,executor', '--trials', '3', '--dry-run', '--out', out, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stderr);
  assert.match(run.stdout, /dry run: nothing was run and nothing was written/);
  assert.match(run.stdout, /Host calls   63 \(7 tasks x 3 arms x 3 trials\)/);
  assert.match(run.stdout, /executor \(not_run: skills-tool path not built\)/);
  assert.equal(await exists(out), false);
  assert.deepEqual(await fs.readdir(machine.scratch).then((names) => names.filter((name) => name === 'bench-runs')), []);
  const json = bench(machine, ['run', '--host', 'claude', '--trials', '2', '--split', 'all', '--dry-run', '--json', '--out', out, ...flagsFor(machine)]);
  const body: unknown = JSON.parse(json.stdout);
  assert.ok(isRecord(body));
  assert.equal(body.host_calls, 9 * 4 * 2);
  assert.equal(body.status, 'dry_run');
});

test('a run produces records, transcripts and a report recomputed from them, in isolation from the account', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'run');
  const arms = 'native,native-index,comb,comb-hook,skillrouter,executor';
  const run = bench(machine, ['run', '--host', 'claude', '--arms', arms, '--trials', '2', '--out', out, ...flagsFor(machine, ['--skillrouter-bin', path.join(machine.bin, 'skill-router')])]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(records.length, 5 * 7 * 2);
  const keys = new Set(records.map((row) => `${row.arm}|${row.task}|${row.trial}`));
  assert.equal(keys.size, records.length);
  for (const row of records) {
    assert.equal(row.suite, 'suite');
    assert.equal(row.host, 'claude');
    assert.equal(row.host_version, '2.1.334 (Claude Code)');
    assert.equal(row.model, 'stand-in-model');
    assert.equal(row.exit, 0);
    assert.equal(row.error, null);
    assert.ok(Array.isArray(row.loaded) && row.first_load === (row.loaded[0] ?? null));
    assert.ok(await exists(path.join(out, 'transcripts', String(row.arm), `${row.task}.${row.trial}.jsonl`)));
  }
  const loadedBy = (arm: string, task: string) => records.filter((row) => row.arm === arm && row.task === task).map((row) => row.loaded);
  assert.deepEqual(loadedBy('native', 't1'), [['tide-chart'], ['tide-chart']]);
  assert.deepEqual(loadedBy('native-index', 't3'), [['kite-repair'], ['kite-repair']]);
  assert.deepEqual(loadedBy('comb-hook', 't2'), [['jam-recipe'], ['jam-recipe']]);
  assert.deepEqual(loadedBy('comb', 't2'), [[], []]);
  assert.deepEqual(loadedBy('native', 't6'), [[], []]);
  assert.deepEqual(loadedBy('skillrouter', 't1'), [[], []]);

  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && Array.isArray(manifest.arms));
  const executor = manifest.arms.filter(isRecord).find((arm) => arm.id === 'executor');
  assert.equal(executor?.status, 'not_run');
  assert.match(String(executor?.reason), /skills-tool path not built/);
  assert.match(String(manifest.command), /^thehivecomb bench run /);
  assert.notEqual(manifest.finished_at, null);

  const report = bench(machine, ['report', out, '--json']);
  assert.equal(report.exit, 0, report.stderr);
  const body: unknown = JSON.parse(report.stdout);
  assert.ok(isRecord(body) && Array.isArray(body.arms));
  const tasks = new Map((await jsonLines(path.join(out, 'tasks.jsonl'))).map((row) => [String(row.id), row]));
  for (const arm of body.arms.filter(isRecord)) {
    if (arm.status === 'not_run') continue;
    const mine = records.filter((row) => row.arm === arm.id && tasks.get(String(row.task))?.split === 'test');
    const withTarget = mine.filter((row) => tasks.get(String(row.task))?.target !== null);
    const without = mine.filter((row) => tasks.get(String(row.task))?.target === null);
    const loaded = (row: Record<string, unknown>) => (Array.isArray(row.loaded) ? row.loaded.map(String) : []);
    const right = withTarget.filter((row) => loaded(row).includes(String(tasks.get(String(row.task))?.target)));
    const wrong = withTarget.filter((row) => loaded(row).some((name) => name !== tasks.get(String(row.task))?.target));
    const clean = without.filter((row) => loaded(row).length === 0);
    const count = (name: string) => (isRecord(arm[name]) ? [arm[name].k, arm[name].n] : []);
    assert.deepEqual(count('right_skill_loaded'), [right.length, withTarget.length], String(arm.id));
    assert.deepEqual(count('clean_miss'), [clean.length, without.length], String(arm.id));
    assert.deepEqual(count('wrong_load'), [wrong.length, withTarget.length], String(arm.id));
  }
  const byId = new Map(body.arms.filter(isRecord).map((arm) => [String(arm.id), arm]));
  const counts = (id: string): unknown[] | null => { const rate = byId.get(id)?.right_skill_loaded; return isRecord(rate) ? [rate.k, rate.n] : null; };
  assert.deepEqual(counts('native'), [10, 10]);
  assert.deepEqual(counts('comb'), [0, 10]);
  assert.ok(Array.isArray(body.differences) && body.differences.some((line) => String(line).startsWith('native beats comb on right skill loaded')));
  const markdown = await fs.readFile(path.join(out, 'report.md'), 'utf8');
  assert.match(markdown, /\| native \| 10\/10 \(100%\)/);
  assert.match(markdown, /\| executor \| not_run/);
  assert.match(markdown, /executor did not run: skills-tool path not built/);
  assert.match(markdown, /Host: claude 2\.1\.334/);

  const log = await jsonLines(machine.envLog);
  assert.equal(log.length, records.length + 5);
  for (const row of log) {
    assert.ok(!inside(String(row.config), out) && path.basename(path.dirname(path.dirname(path.dirname(String(row.config))))).startsWith('thehivecomb-bench-arms-'), String(row.config));
    assert.ok(!inside(String(row.home), out), String(row.home));
    assert.ok(Array.isArray(row.keys) && !row.keys.includes('SECRET_SENTINEL'));
  }
  assert.equal(await exists(path.join(out, 'arms')), false);
  const registrations = (await fs.readFile(machine.claudeLog, 'utf8')).split('\n').filter((line) => line.includes('"skill-router"'));
  assert.ok(registrations.some((line) => line.includes('--no-pack') && line.includes('mcp')), registrations.join('\n'));
});

test('a stopped run continues without repeating a trial', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'resume');
  const args = ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '2', '--out', out, ...flagsFor(machine)];
  const first = bench(machine, [...args, '--max-trials', '5']);
  assert.equal(first.exit, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /Stopped early/);
  const before = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(before.length, 5);
  const runsBefore = (await fs.readFile(machine.claudeLog, 'utf8')).split('\n').filter((line) => line.includes('"-p"')).length;
  assert.equal(runsBefore, 5 + 2);
  const manifestBefore: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifestBefore) && manifestBefore.finished_at === null);
  const second = bench(machine, args);
  assert.equal(second.exit, 0, second.stdout + second.stderr);
  const after = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(after.length, 2 * 7 * 2);
  assert.equal(new Set(after.map((row) => `${row.arm}|${row.task}|${row.trial}`)).size, after.length);
  assert.deepEqual(after.slice(0, 5), before);
  const runsAfter = (await fs.readFile(machine.claudeLog, 'utf8')).split('\n').filter((line) => line.includes('"-p"')).length;
  assert.equal(runsAfter, after.length + 4);
  const different = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '3', '--out', out, ...flagsFor(machine)]);
  assert.equal(different.exit, 2);
  assert.match(different.stderr, /different trials/);
});

test('a host that fails is recorded as an error and left out of the rates', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'fail');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine)], { FAKE_AGENT_FAIL: '1', THEHIVECOMB_BENCH_ENV: 'FAKE_AGENT_FAIL' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(records.length, 2);
  for (const row of records) { assert.equal(row.exit, 3); assert.match(String(row.error), /forced failure/); assert.equal(row.error_class, 'infrastructure'); }
  const report: unknown = JSON.parse(bench(machine, ['report', out, '--json']).stdout);
  assert.ok(isRecord(report) && Array.isArray(report.arms));
  const native = report.arms[0];
  assert.ok(isRecord(native) && isRecord(native.right_skill_loaded));
  assert.equal(native.right_skill_loaded.n, 0);
  assert.equal(native.infrastructure_errors, 2);
  assert.equal(native.outcome_endings, 0);
});

test('Codex runs through its own stand-in, and its prompt-hook arm is reported not_run with the reason', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'codex');
  const run = bench(machine, ['run', '--host', 'codex', '--model', 'stand-in', '--arms', 'native,comb,comb-hook', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(records.length, 4);
  assert.deepEqual(records.filter((row) => row.arm === 'native' && row.task === 't1').map((row) => row.loaded), [['tide-chart']]);
  assert.deepEqual(records.filter((row) => row.arm === 'comb').map((row) => row.loaded), [[], []]);
  assert.ok(records.every((row) => row.host === 'codex' && row.host_version === 'codex-cli 0.173.0'));
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && Array.isArray(manifest.arms));
  const hook = manifest.arms.filter(isRecord).find((arm) => arm.id === 'comb-hook');
  assert.equal(hook?.status, 'not_run');
  assert.match(String(hook?.reason), /Codex runs a prompt hook only after you review and trust it/);
});

test('a host that is missing, or signed out, stops the run before any host call', async (t) => {
  const machine = await machineFor(t);
  const missing = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--out', path.join(machine.scratch, 'x'), '--suite', machine.suite, '--claude-bin', '/nonexistent/claude', '--codex-bin', '/nonexistent/codex', '--skillrouter-bin', '/nonexistent/s', '--executor-bin', '/nonexistent/e']);
  assert.equal(missing.exit, 1);
  assert.match(missing.stderr, /Claude Code is not installed/);
  const signedOut = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--out', path.join(machine.scratch, 'y'), ...flagsFor(machine)], { CLAUDE_CODE_OAUTH_TOKEN: '' });
  assert.equal(signedOut.exit, 1);
  assert.match(signedOut.stderr, /claude setup-token/);
  assert.equal(await exists(path.join(machine.scratch, 'y')), false);
  const notARun = bench(machine, ['report', machine.scratch]);
  assert.equal(notARun.exit, 1);
  assert.match(notARun.stderr, /not a bench run directory/);
});

const reportJson = (machine: Machine, out: string): Record<string, unknown> => {
  const report = bench(machine, ['report', out, '--json']);
  assert.equal(report.exit, 0, report.stderr);
  const body: unknown = JSON.parse(report.stdout);
  assert.ok(isRecord(body) && Array.isArray(body.arms));
  return body;
};

const armRow = (body: Record<string, unknown>, id: string): Record<string, unknown> => {
  const arms = Array.isArray(body.arms) ? body.arms.filter(isRecord) : [];
  const row = arms.find((arm) => arm.id === id);
  assert.ok(row, `no ${id} in the report`);
  return row;
};

const rateOf = (row: Record<string, unknown>, name: string): unknown[] => {
  const value = row[name];
  assert.ok(isRecord(value), `no ${name}`);
  return [value.k, value.n];
};

const quickRun = (machine: Machine, out: string, extra: string[], env: NodeJS.ProcessEnv = {}) =>
  bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine), ...extra], env);

test('a trial that ends after real work stays in the rates with what it loaded', async (t) => {
  const machine = await machineFor(t);
  for (const mode of ['max-turns', 'tool-error']) {
    const out = path.join(machine.scratch, mode);
    const run = quickRun(machine, out, [], { FAKE_AGENT_MODE: mode });
    assert.equal(run.exit, 0, run.stdout + run.stderr);
    const rows = await jsonLines(path.join(out, 'records.jsonl'));
    const first = rows.find((row) => row.task === 't1');
    assert.equal(first?.error_class, 'outcome', mode);
    assert.deepEqual(first?.loaded, ['tide-chart'], mode);
    const native = armRow(reportJson(machine, out), 'native');
    assert.deepEqual(rateOf(native, 'right_skill_loaded'), [1, 1], mode);
    assert.equal(native.infrastructure_errors, mode === 'max-turns' ? 0 : 1, mode);
  }
  const timeout = path.join(machine.scratch, 'timeout');
  const slow = quickRun(machine, timeout, ['--timeout-s', '1'], { FAKE_AGENT_SLEEP_MS: '4000' });
  assert.equal(slow.exit, 0, slow.stdout + slow.stderr);
  const timed = await jsonLines(path.join(timeout, 'records.jsonl'));
  assert.ok(timed.length === 2 && timed.every((row) => row.error_class === 'outcome' && /timeout/.test(String(row.error))));
  const native = armRow(reportJson(machine, timeout), 'native');
  assert.deepEqual(rateOf(native, 'clean_miss'), [1, 1]);
  assert.equal(native.outcome_endings, 2);
});

test('spawn failures, rate limits and a missing result event are infrastructure errors that no rate counts', async (t) => {
  const machine = await machineFor(t);
  const cases: Array<[string, NodeJS.ProcessEnv]> = [
    ['forced', { FAKE_AGENT_FAIL: '1' }],
    ['rate-limit', { FAKE_AGENT_MODE: 'rate-limit' }],
    ['no-result', { FAKE_AGENT_MODE: 'no-result' }],
  ];
  for (const [name, env] of cases) {
    const out = path.join(machine.scratch, name);
    const run = quickRun(machine, out, [], env);
    assert.equal(run.exit, 0, run.stdout + run.stderr);
    const rows = await jsonLines(path.join(out, 'records.jsonl'));
    assert.ok(rows.length === 2 && rows.every((row) => row.error_class === 'infrastructure'), name);
    const native = armRow(reportJson(machine, out), 'native');
    assert.deepEqual(rateOf(native, 'right_skill_loaded'), [0, 0], name);
    assert.equal(native.infrastructure_errors, 2, name);
    assert.match(run.stdout, /infrastructure/, name);
  }
});

test('--retry-errors redoes infrastructure errors and leaves outcome-bearing endings alone', async (t) => {
  const machine = await machineFor(t);
  const callsOf = async () => (await fs.readFile(machine.claudeLog, 'utf8')).split('\n').filter((line) => line.includes('"-p"')).length;
  const broken = path.join(machine.scratch, 'broken');
  const first = quickRun(machine, broken, [], { FAKE_AGENT_MODE: 'rate-limit' });
  assert.equal(first.exit, 0, first.stdout + first.stderr);
  const unfinished: unknown = JSON.parse(await fs.readFile(path.join(broken, 'run.json'), 'utf8'));
  assert.ok(isRecord(unfinished) && unfinished.finished_at === null);
  const callsBefore = await callsOf();
  const redo = quickRun(machine, broken, ['--retry-errors']);
  assert.equal(redo.exit, 0, redo.stdout + redo.stderr);
  assert.equal(await callsOf() - callsBefore, 2 + 1);
  const latest = new Map((await jsonLines(path.join(broken, 'records.jsonl'))).map((row) => [`${row.task}`, row]));
  assert.ok([...latest.values()].every((row) => row.error === null && row.error_class === null));
  const finished: unknown = JSON.parse(await fs.readFile(path.join(broken, 'run.json'), 'utf8'));
  assert.ok(isRecord(finished) && finished.finished_at !== null);
  assert.deepEqual(rateOf(armRow(reportJson(machine, broken), 'native'), 'right_skill_loaded'), [1, 1]);

  const ended = path.join(machine.scratch, 'ended');
  assert.equal(quickRun(machine, ended, [], { FAKE_AGENT_MODE: 'max-turns' }).exit, 0);
  const callsAfterOutcome = await callsOf();
  const again = quickRun(machine, ended, ['--retry-errors']);
  assert.equal(again.exit, 0, again.stdout + again.stderr);
  assert.equal(await callsOf(), callsAfterOutcome + 1);
  assert.ok((await jsonLines(path.join(ended, 'records.jsonl'))).every((row) => row.error_class === 'outcome'));
});

test('the report calls no difference while an arm has infrastructure errors or the arms differ in n', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'compare');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '2', '--tasks', 't1,t2,t3,t4,t5', '--out', out, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const lines = (await fs.readFile(path.join(out, 'records.jsonl'), 'utf8')).split('\n').filter(Boolean);
  const differences = (body: Record<string, unknown>) => (Array.isArray(body.differences) ? body.differences.map(String) : []);
  assert.ok(differences(reportJson(machine, out)).some((line) => line.startsWith('native beats comb')));

  const broken: unknown = JSON.parse(lines.find((line) => line.includes('"arm":"comb"')) ?? '{}');
  assert.ok(isRecord(broken));
  const withError = [...lines, JSON.stringify({ ...broken, loaded: [], first_load: null, error: 'API Error: 429', error_class: 'infrastructure' })];
  await fs.writeFile(path.join(out, 'records.jsonl'), withError.join('\n') + '\n');
  const refused = reportJson(machine, out);
  assert.deepEqual(differences(refused), []);
  assert.equal(armRow(refused, 'comb').infrastructure_errors, 1);
  assert.ok(Array.isArray(refused.notes) && refused.notes.some((note) => /No difference is called/.test(String(note)) && /infrastructure/.test(String(note))));

  const short = lines.filter((line) => !(line.includes('"arm":"native"') && line.includes('"task":"t1"') && line.includes('"trial":1')));
  await fs.writeFile(path.join(out, 'records.jsonl'), short.join('\n') + '\n');
  const unequal = reportJson(machine, out);
  assert.deepEqual(differences(unequal), []);
  assert.ok(Array.isArray(unequal.notes) && unequal.notes.some((note) => /No difference is called/.test(String(note)) && /same number/.test(String(note))));
});

test('a Codex run with no turn.completed is an infrastructure error', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'codex-open');
  const run = bench(machine, ['run', '--host', 'codex', '--model', 'stand-in', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine)], { FAKE_AGENT_MODE: 'no-result' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const rows = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(rows[0]?.error_class, 'infrastructure');
});

test('an arm whose loads cannot be observed is not_run before any trial', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'blind');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '1', '--tasks', 't1,t2', '--out', out, ...flagsFor(machine)], { FAKE_AGENT_BLIND: '/comb/home' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && Array.isArray(manifest.arms));
  const comb = manifest.arms.filter(isRecord).find((arm) => arm.id === 'comb');
  assert.equal(comb?.status, 'not_run');
  assert.match(String(comb?.reason), /^load not observable on this host/);
  assert.equal(manifest.arms.filter(isRecord).find((arm) => arm.id === 'native')?.status, 'run');
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  assert.deepEqual(new Set(records.map((row) => row.arm)), new Set(['native']));
  const calls = (await fs.readFile(machine.claudeLog, 'utf8')).split('\n').filter((line) => line.includes('"-p"'));
  assert.equal(calls.length, 2 + 2);
  assert.equal(calls.filter((line) => /skill named/.test(line)).length, 2);
  assert.ok(await exists(path.join(out, 'transcripts', 'native', 'canary.jsonl')));
});

test('an MCP server the host reports as failed makes the trial an infrastructure error', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'mcp');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '1', '--tasks', 't1,t2', '--out', out, ...flagsFor(machine)], { FAKE_AGENT_MCP_STATUS: 'failed' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  const comb = records.filter((row) => row.arm === 'comb');
  assert.equal(comb.length, 2);
  for (const row of comb) { assert.equal(row.error_class, 'infrastructure'); assert.match(String(row.error), /theangry-skills.*failed/); }
  assert.ok(records.filter((row) => row.arm === 'native').every((row) => row.error === null));
  const body = reportJson(machine, out);
  assert.equal(armRow(body, 'comb').infrastructure_errors, 2);
  assert.deepEqual(rateOf(armRow(body, 'comb'), 'right_skill_loaded'), [0, 0]);
});

test('loads are seen through grep -n and rg -n output and across two pages of one read', () => {
  const skills: Skill[] = skillDefs.map(([name, description]) => ({ name, description, body: `# ${name}\n\n1. First step for ${name}.\n2. Second step for ${name}.`, dir: '/x' }));
  const lines = skills[0]!.body.split('\n');
  const grep = lines.map((line, index) => `${index + 1}:${line}`).join('\n');
  assert.deepEqual(detectLoads([grep], skills), ['tide-chart']);
  const withFile = lines.map((line, index) => `skills/tide-chart/SKILL.md:${index + 1}:${line}`).join('\n');
  assert.deepEqual(detectLoads([withFile], skills), ['tide-chart']);
  const numbered = (from: number, part: string[]) => part.map((line, index) => `${String(from + index).padStart(6)}→${line}`).join('\n');
  assert.deepEqual(detectLoads([numbered(1, lines.slice(0, 2)), numbered(3, lines.slice(2))], skills), ['tide-chart']);
  assert.deepEqual(detectLoads([numbered(1, lines.slice(0, 2)), 'unrelated', numbered(3, lines.slice(2))], skills), []);
  assert.deepEqual(detectLoads([numbered(1, lines.slice(0, 2))], skills), []);
});

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent + path.sep);

test('each trial runs in a fresh temp directory outside the run directory and the arm home, with only user settings', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'iso');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const log = await jsonLines(machine.envLog);
  assert.ok(log.length >= 4);
  const temp = await fs.realpath(os.tmpdir());
  for (const row of log) {
    const cwd = await fs.realpath(String(row.cwd)).catch(() => String(row.cwd));
    const home = String(row.home);
    const armsRoot = path.dirname(path.dirname(home));
    assert.ok(inside(cwd, temp) && !inside(cwd, out) && !inside(cwd, armsRoot), `cwd ${cwd}`);
    assert.ok(inside(home, temp) && !inside(home, out), `home ${home}`);
    assert.notEqual(path.dirname(cwd), path.dirname(home));
    const argv = Array.isArray(row.argv) ? row.argv.map(String) : [];
    assert.equal(argv[argv.indexOf('--setting-sources') + 1], 'user');
    assert.equal(await exists(cwd), false);
    assert.equal(await exists(home), false);
  }
});

test('the work directory preflight refuses a parent that carries instructions, config or a repository', async (t) => {
  const machine = await machineFor(t);
  for (const marker of ['CLAUDE.md', 'AGENTS.md', '.claude', '.codex', '.mcp.json', '.git']) {
    const base = path.join(machine.scratch, `poisoned-${marker}`);
    await fs.mkdir(path.join(base, 'tmp'), { recursive: true });
    if (marker.includes('.') && !marker.startsWith('.') ) await fs.writeFile(path.join(base, marker), 'x');
    else if (marker === '.mcp.json') await fs.writeFile(path.join(base, marker), '{}');
    else await fs.mkdir(path.join(base, marker));
    const out = path.join(machine.scratch, `out-${marker}`);
    const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine)], { TMPDIR: path.join(base, 'tmp') });
    assert.equal(run.exit, 1, `${marker}: ${run.stdout}${run.stderr}`);
    assert.ok(run.stderr.includes(marker), `${marker}: ${run.stderr}`);
    assert.equal((await fs.readFile(machine.claudeLog, 'utf8').catch(() => '')).split('\n').filter((line) => line.includes('"-p"')).length, 0);
    assert.deepEqual(await fs.readdir(path.join(base, 'tmp')), [], marker);
  }
});

const waitFor = async (check: () => Promise<boolean>) => {
  for (let attempt = 0; attempt < 400; attempt += 1) { if (await check()) return; await new Promise((resolve) => setTimeout(resolve, 50)); }
  assert.fail('timed out waiting');
};

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  test(`${signal} stops the host, waits for it, and removes the arm homes and work directories`, async (t) => {
    const machine = await machineFor(t);
    const out = path.join(machine.scratch, `signal-${signal}`);
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src/cli.js'), 'bench', 'run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine)], {
      cwd: machine.scratch, env: { ...machine.env, FAKE_AGENT_SLEEP_MS: '30000' }, stdio: 'ignore',
    });
    const closed = new Promise<number | null>((resolve) => child.once('close', (code) => resolve(code)));
    await waitFor(async () => (await jsonLines(machine.envLog)).some((row) => String(row.argv).includes('t1') || String(row.argv).includes('tide')));
    const rows = await jsonLines(machine.envLog);
    const row = rows[rows.length - 1]!;
    const home = String(row.home);
    assert.equal(await exists(home), true);
    child.kill(signal);
    const code = await closed;
    assert.equal(code, signal === 'SIGINT' ? 130 : 143);
    assert.throws(() => process.kill(Number(row.pid), 0));
    assert.equal(await exists(home), false);
    assert.equal(await exists(String(row.cwd)), false);
  });
}

test('the copied Codex auth file never lands in the run directory and is gone when the run ends', async (t) => {
  const machine = await machineFor(t);
  const auth = path.join(machine.scratch, 'auth.json');
  await fs.writeFile(auth, '{"token":"stand-in"}');
  const out = path.join(machine.scratch, 'codex-auth');
  const run = bench(machine, ['run', '--host', 'codex', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--model', 'stand-in', '--out', out, ...flagsFor(machine, ['--codex-auth-file', auth])], { OPENAI_API_KEY: '' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const row = (await jsonLines(machine.envLog))[0]!;
  assert.equal(inside(String(row.config), out), false);
  assert.equal(await exists(path.join(String(row.config), 'auth.json')), false);
  const found: string[] = [];
  const walk = async (dir: string) => { for (const entry of await fs.readdir(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) await walk(full); else if (entry.name === 'auth.json') found.push(full); } };
  await walk(out);
  assert.deepEqual(found, []);
});

test('SkillRouter runs with its own line, the report quotes it with its scope, and no comb arm is said to beat it', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'router');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb-hook,skillrouter', '--trials', '2', '--out', out, ...flagsFor(machine, ['--skillrouter-bin', path.join(machine.bin, 'skill-router')])]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const body = reportJson(machine, out);
  const differences = Array.isArray(body.differences) ? body.differences.map(String) : [];
  assert.ok(differences.some((line) => line.startsWith('native beats skillrouter')), differences.join('\n'));
  assert.deepEqual(differences.filter((line) => /skillrouter/.test(line) && /comb/.test(line)), []);
  const notes = Array.isArray(body.notes) ? body.notes.map(String) : [];
  const note = notes.find((line) => line.includes(skillrouterInstruction));
  assert.ok(note, notes.join('\n'));
  assert.match(note, /design, copy, SEO, accessibility, performance or motion/);
  assert.match(note, /developer work/);
  assert.match(await fs.readFile(path.join(out, 'report.md'), 'utf8'), /route_skill/);
});

test('--out refuses a directory that has files and no bench run', async (t) => {
  const machine = await machineFor(t);
  const full = path.join(machine.scratch, 'full');
  await fs.mkdir(full);
  await fs.writeFile(path.join(full, 'keep.txt'), 'mine');
  for (const extra of [[], ['--dry-run']]) {
    const run = quickRun(machine, full, extra);
    assert.equal(run.exit, 2, run.stdout + run.stderr);
    assert.match(run.stderr, /is not empty and holds no bench run/);
  }
  assert.deepEqual(await fs.readdir(full), ['keep.txt']);
  const empty = path.join(machine.scratch, 'empty');
  await fs.mkdir(empty);
  assert.equal(quickRun(machine, empty, []).exit, 0);
});

test('the commands that set an arm up run with the arm environment, never the real HOME', async (t) => {
  const machine = await machineFor(t);
  const realHome = path.join(machine.scratch, 'real-home');
  await fs.mkdir(realHome);
  const out = path.join(machine.scratch, 'setup-env');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'comb', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine)], { HOME: realHome });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const calls = (await jsonLines(machine.homeLog)).filter((row) => Array.isArray(row.argv) && row.argv[0] === 'mcp');
  assert.ok(calls.length >= 2, JSON.stringify(calls));
  for (const call of calls) {
    assert.notEqual(call.home, realHome, JSON.stringify(call));
    assert.ok(String(call.home).includes('thehivecomb-bench-arms-'), JSON.stringify(call));
  }
});

test('Executor is not_run because its skills-tool path is not built, and its app flags are gone', async (t) => {
  const machine = await machineFor(t);
  const present = path.join(machine.bin, 'skill-router');
  const doctor = bench(machine, ['doctor', '--json', '--host', 'claude', ...machine.hostFlags, '--executor-bin', present]);
  const body: unknown = JSON.parse(doctor.stdout);
  assert.ok(isRecord(body) && Array.isArray(body.hosts));
  const host = body.hosts[0];
  assert.ok(isRecord(host) && Array.isArray(host.arms));
  const executor = host.arms.filter(isRecord).find((arm) => arm.id === 'executor');
  assert.equal(executor?.ok, false);
  assert.equal(executor?.reason, 'skills-tool path not built');
  const flag = bench(machine, ['run', '--host', 'claude', '--dry-run', '--executor-app', 'x', ...flagsFor(machine)]);
  assert.equal(flag.exit, 2);
  assert.match(flag.stderr, /Unknown bench option: --executor-app/);
});

test('a run needs a readable host version and a known model, and Codex needs --model', async (t) => {
  const machine = await machineFor(t);
  const noModel = bench(machine, ['run', '--host', 'codex', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--out', path.join(machine.scratch, 'cx'), ...flagsFor(machine)]);
  assert.equal(noModel.exit, 2, noModel.stdout + noModel.stderr);
  assert.match(noModel.stderr, /--model/);
  const dry = bench(machine, ['run', '--host', 'codex', '--arms', 'native', '--dry-run', ...flagsFor(machine)]);
  assert.equal(dry.exit, 2);

  const blind = path.join(machine.bin, 'claude-blind');
  await fs.writeFile(blind, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  const noVersion = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--out', path.join(machine.scratch, 'nv'), '--suite', machine.suite, '--claude-bin', blind, '--codex-bin', path.join(machine.bin, 'codex')]);
  assert.equal(noVersion.exit, 1, noVersion.stdout + noVersion.stderr);
  assert.match(noVersion.stderr, /version/);

  const out = path.join(machine.scratch, 'nm');
  const unknown = quickRun(machine, out, [], { FAKE_AGENT_NO_MODEL: '1' });
  assert.equal(unknown.exit, 1, unknown.stdout + unknown.stderr);
  assert.match(unknown.stderr, /model/);
  assert.equal(await exists(path.join(out, 'records.jsonl')), false);
  const named = quickRun(machine, path.join(machine.scratch, 'nm2'), ['--model', 'stand-in'], { FAKE_AGENT_NO_MODEL: '1' });
  assert.equal(named.exit, 0, named.stdout + named.stderr);
  assert.ok((await jsonLines(path.join(machine.scratch, 'nm2', 'records.jsonl'))).every((row) => row.model === 'stand-in'));
});

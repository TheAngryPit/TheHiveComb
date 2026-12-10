import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { fakeClaudeSource } from './fake-claude.js';
import { fakeCodexSource } from './fake-codex.js';
import { fakeExecutorSource } from './fake-executor.js';
import { isRecord } from './is-record.js';

export const skillDefs: Array<[string, string, string]> = [
  ['tide-chart', 'Compile tide charts and harbor schedules for coastal sailing trips.', 'Compile a tide chart for the harbor schedules on our sailing trip.'],
  ['jam-recipe', 'Cook strawberry jam from fresh fruit with exact sugar ratios.', 'Cook strawberry jam from fresh fruit and get the sugar ratios right.'],
  ['kite-repair', 'Repair torn kite fabric and replace broken spars.', 'My kite fabric is torn and the spars are broken, so repair it.'],
  ['chess-opening', 'Study chess opening theory and prepare repertoire lines.', 'Prepare my chess repertoire lines and study opening theory.'],
  ['bee-inspection', 'Inspect beehive frames for brood health and queen activity.', 'Inspect the beehive frames and check brood health and queen activity.'],
];

export type Machine = { scratch: string; bin: string; suite: string; env: NodeJS.ProcessEnv; hostFlags: string[]; claudeLog: string; envLog: string; homeLog: string; executorBin: string; executorLog: string };

export async function writeSuite(dir: string): Promise<void> {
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

export async function machineFor(t: TestContext): Promise<Machine> {
  const scratch = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bench-')));
  const bin = path.join(scratch, 'bin');
  await fs.mkdir(bin, { recursive: true });
  await fs.writeFile(path.join(bin, 'claude'), fakeClaudeSource(process.execPath), { mode: 0o700 });
  await fs.writeFile(path.join(bin, 'codex'), fakeCodexSource(process.execPath), { mode: 0o700 });
  await fs.writeFile(path.join(bin, 'skill-router'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const executorBin = path.join(bin, 'executor');
  await fs.writeFile(executorBin, fakeExecutorSource(process.execPath), { mode: 0o700 });
  const suite = path.join(scratch, 'suite');
  await writeSuite(suite);
  const claudeLog = path.join(scratch, 'claude.log');
  const envLog = path.join(scratch, 'env.log');
  const homeLog = path.join(scratch, 'home.log');
  const executorLog = path.join(scratch, 'executor.log');
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  return {
    scratch, bin, suite, claudeLog, envLog, homeLog, executorBin, executorLog,
    env: { PATH: `${bin}:/usr/bin:/bin`, TMPDIR: os.tmpdir(), CLAUDE_CODE_OAUTH_TOKEN: 'stand-in', OPENAI_API_KEY: 'stand-in', SECRET_SENTINEL: 'must-not-reach-the-host', FAKE_CLAUDE_LOG: claudeLog, FAKE_AGENT_ENV_LOG: envLog, FAKE_CLAUDE_HOME_LOG: homeLog, FAKE_EXECUTOR_LOG: executorLog, FAKE_EXECUTOR_SKILLS: path.join(suite, 'skills'), THEHIVECOMB_BENCH_ENV: 'FAKE_CLAUDE_LOG,FAKE_AGENT_ENV_LOG,FAKE_CLAUDE_HOME_LOG,FAKE_AGENT_MODE,FAKE_AGENT_FAIL,FAKE_AGENT_SLEEP_MS,FAKE_AGENT_MCP_STATUS,FAKE_AGENT_BLIND,FAKE_AGENT_NO_CANARY_LOAD,FAKE_AGENT_NO_MODEL,FAKE_AGENT_LATENCY_MS,FAKE_AGENT_RUNNING_DIR,FAKE_AGENT_RUN_HOOK,FAKE_AGENT_USAGE,FAKE_EXECUTOR_LOG,FAKE_EXECUTOR_SKILLS,FAKE_EXECUTOR_APP,FAKE_EXECUTOR_OMIT,FAKE_EXECUTOR_EXTRA,FAKE_EXECUTOR_OTHER_APPS,FAKE_EXECUTOR_SIGNED_OUT' },
    hostFlags: ['--claude-bin', path.join(bin, 'claude'), '--codex-bin', path.join(bin, 'codex'), '--skillrouter-bin', '/nonexistent/skill-router', '--executor-bin', '/nonexistent/executor'],
  };
}

export function bench(machine: Machine, args: string[], env: NodeJS.ProcessEnv = {}) {
  const child = spawnSync(process.execPath, [path.join(import.meta.dirname, '../../src/cli.js'), 'bench', ...args], { cwd: machine.scratch, encoding: 'utf8', timeout: 240_000, env: { ...machine.env, ...env } });
  return { exit: child.status, stdout: child.stdout, stderr: child.stderr };
}

export const hostArgs = (machine: Machine) => [...machine.hostFlags, '--suite', machine.suite];
export const flagsFor = (machine: Machine, extra: string[] = []) => [...hostArgs(machine), '--min-turn-ms', '0', ...extra];

export async function jsonLines(file: string): Promise<Record<string, unknown>[]> {
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  return text.split('\n').filter(Boolean).map((line) => { const row: unknown = JSON.parse(line); assert.ok(isRecord(row)); return row; });
}

export const exists = (file: string) => fs.stat(file).then(() => true, () => false);

export const reportJson = (machine: Machine, out: string): Record<string, unknown> => {
  const report = bench(machine, ['report', out, '--json']);
  assert.equal(report.exit, 0, report.stderr);
  const body: unknown = JSON.parse(report.stdout);
  assert.ok(isRecord(body) && Array.isArray(body.arms));
  return body;
};

export const armRow = (body: Record<string, unknown>, id: string): Record<string, unknown> => {
  const arms = Array.isArray(body.arms) ? body.arms.filter(isRecord) : [];
  const row = arms.find((arm) => arm.id === id);
  assert.ok(row, `no ${id} in the report`);
  return row;
};

export const rateOf = (row: Record<string, unknown>, name: string): unknown[] => {
  const value = row[name];
  assert.ok(isRecord(value), `no ${name}`);
  return [value.k, value.n];
};

export const quickRun = (machine: Machine, out: string, extra: string[], env: NodeJS.ProcessEnv = {}) =>
  bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine), ...extra], env);

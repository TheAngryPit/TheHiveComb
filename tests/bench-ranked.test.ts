import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { adapters, type ArmAdapter, type ArmOptions } from '../src/bench/arms.js';
import { loadSuite } from '../src/bench/suite.js';
import type { Suite } from '../src/bench/types.js';
import { rankedHistoryRows } from '../src/bench/usage-history.js';
import { defaultMcpName } from '../src/gateway/router-skill.js';
import { UsageStore } from '../src/gateway/usage.js';
import { bench, flagsFor, machineFor, type Machine } from './fixtures/bench-machine.js';
import { post, rpc } from './fixtures/gateway.js';
import { isRecord } from './fixtures/is-record.js';
import { meta } from './fixtures/ranking.js';

const DAY = 86_400_000;
const devTargets = ['dev-alpha', 'dev-beta'];
const testOnly = ['aa-test-delta', 'aa-test-gamma'];
const untargeted = ['noise-one', 'noise-three', 'noise-two'];

async function writeRankedSuite(root: string): Promise<Suite> {
  const dir = path.join(root, 'ranked-suite');
  for (const name of [...devTargets, ...testOnly, ...untargeted]) {
    await fs.mkdir(path.join(dir, 'skills', name), { recursive: true });
    await fs.writeFile(path.join(dir, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${JSON.stringify(`Use when working on ${name}.`)}\n---\n\n# ${name}\n\n1. First step for ${name}.\n`);
  }
  const rows = [
    { id: 'd1', prompt: 'Plan the first change.', target: 'dev-alpha', split: 'dev' },
    { id: 'd2', prompt: 'Plan the second change.', target: 'dev-beta', split: 'dev' },
    { id: 'd3', prompt: 'Tell me a joke.', target: null, split: 'dev' },
    { id: 't1', prompt: 'Plan the third change.', target: 'aa-test-gamma', split: 'test' },
    { id: 't2', prompt: 'Plan the fourth change.', target: 'aa-test-delta', split: 'test' },
    { id: 't3', prompt: 'Name a color.', target: null, split: 'test' },
  ];
  await fs.writeFile(path.join(dir, 'tasks.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  return loadSuite(dir);
}

async function rankedSuite(t: TestContext): Promise<{ root: string; suite: Suite }> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bench-ranked-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, suite: await writeRankedSuite(root) };
}

const adapterFor = (id: string): ArmAdapter => {
  const adapter = adapters.find((entry) => String(entry.id) === id);
  assert.ok(adapter, `the bench has no ${id} arm`);
  return adapter;
};

const armOptions = (machine: Machine): ArmOptions => ({
  cliPath: path.join(import.meta.dirname, '../src/cli.js'), env: machine.env, extraEnvNames: String(machine.env.THEHIVECOMB_BENCH_ENV).split(','),
  codexAuthFile: null, executorApp: 'bench', executorHome: null, typesafeKeyFile: null, typesafeBaseUrl: null,
});

const bins = (machine: Machine) => ({ claude: path.join(machine.bin, 'claude'), codex: null, executor: null, skillrouter: null });

async function setUpArm(t: TestContext, machine: Machine, suite: Suite, root: string, id: string): Promise<string> {
  const armDir = path.join(root, 'arms', id);
  const runtime = await adapterFor(id).setup({ host: 'claude', bins: bins(machine), suite, armDir, options: armOptions(machine) });
  t.after(() => runtime.stop());
  return armDir;
}

async function reach(armDir: string): Promise<{ port: number; token: string }> {
  const config: unknown = JSON.parse(await fs.readFile(path.join(armDir, 'home', '.claude', '.claude.json'), 'utf8'));
  assert.ok(isRecord(config) && isRecord(config.mcpServers));
  const server = config.mcpServers[defaultMcpName];
  assert.ok(isRecord(server) && typeof server.url === 'string' && isRecord(server.headers));
  const header = Object.entries(server.headers).find(([name]) => name.toLowerCase() === 'authorization');
  return { port: Number(new URL(server.url).port), token: String(header?.[1]).replace(/^Bearer\s+/i, '') };
}

const modern = (method: string, params: Record<string, unknown> = {}) => rpc(method, { ...params, _meta: meta });

async function listing(gateway: { port: number; token: string }): Promise<string[]> {
  await post(gateway.port, modern('initialize'), { token: gateway.token });
  const reply = await post(gateway.port, modern('skills/list'), { token: gateway.token });
  assert.equal(reply.status, 200);
  return reply.json.result.skills.map((row: { frontmatter: { name: string } }) => row.frontmatter.name);
}

test('the seeded history names only dev-split targets and skills no task asks for, never a test-only target', async (t) => {
  const { suite } = await rankedSuite(t);
  const rows = rankedHistoryRows(suite);
  const named = new Set(rows.map((row) => row.folder));
  assert.ok(rows.length > 0, 'the history has rows');
  for (const target of devTargets) assert.ok(named.has(target), `${target} is a dev target and has loads`);
  for (const target of testOnly) assert.ok(!named.has(target), `${target} is only a test target and has no load`);
  assert.ok([...named].every((folder) => devTargets.includes(folder) || untargeted.includes(folder)));
  assert.ok(untargeted.some((folder) => named.has(folder)), 'the background loads other skills');
  for (const target of devTargets) assert.ok(rows.filter((row) => row.folder === target).length >= 3, `${target} has several loads`);
});

test('the loads of a skill are spread over the past 30 days, and no two are close enough for a replaced-load rule to drop one', async (t) => {
  const { suite } = await rankedSuite(t);
  const rows = rankedHistoryRows(suite);
  assert.ok(rows.every((row) => row.agoMs > 0 && row.agoMs <= 30 * DAY));
  assert.ok(rows.every((row) => /^[0-9a-f]{32}$/.test(row.hash)));
  for (const target of devTargets) {
    const ages = rows.filter((row) => row.folder === target).map((row) => row.agoMs);
    assert.ok(Math.max(...ages) - Math.min(...ages) >= 15 * DAY, `${target} is used across most of the month`);
  }
  const ages = rows.map((row) => row.agoMs).sort((a, b) => a - b);
  ages.slice(1).forEach((age, index) => assert.ok(age - ages[index]! >= 60_000, 'two loads less than a minute apart'));
});

test('the same suite and seed give the same rows, another seed gives others, and what the test prompts say changes nothing', async (t) => {
  const { suite } = await rankedSuite(t);
  const first = rankedHistoryRows(suite, 7);
  assert.deepEqual(rankedHistoryRows(suite, 7), first);
  assert.deepEqual(rankedHistoryRows({ ...suite }), rankedHistoryRows(suite));
  assert.notDeepEqual(rankedHistoryRows(suite, 8), first);
  const reworded: Suite = { ...suite, tasks: [...suite.tasks].reverse().map((task) => (task.split === 'test' ? { ...task, prompt: `${task.prompt} Reworded.` } : task)) };
  assert.deepEqual(rankedHistoryRows(reworded, 7), first);
});

test('the comb-ranked arm\'s own gateway lists the skills its history names before the ones it does not, though the others sort first by name', async (t) => {
  const machine = await machineFor(t);
  const { root, suite } = await rankedSuite(t);
  const armDir = await setUpArm(t, machine, suite, root, 'comb-ranked');
  const gateway = await reach(armDir);
  const seeded = new Set(rankedHistoryRows(suite).map((row) => row.folder));
  const above = (order: string[], others: string[]) => {
    for (const folder of seeded) for (const other of others) assert.ok(order.indexOf(folder) >= 0 && order.indexOf(folder) < order.indexOf(other), `${folder} before ${other} in ${order.join(' ')}`);
  };
  const order = await listing(gateway);
  assert.equal(order.length, devTargets.length + testOnly.length + untargeted.length);
  above(order, testOnly);
});

test('a load by the arm\'s own harness, as the canary makes, leaves the seeded ranking in force', async (t) => {
  const machine = await machineFor(t);
  const { root, suite } = await rankedSuite(t);
  const armDir = await setUpArm(t, machine, suite, root, 'comb-ranked');
  const gateway = await reach(armDir);
  const canary = suite.skills[0]!.name;
  assert.ok(!devTargets.includes(canary), 'the canary skill is not one the history favours, so only the seeding keeps the history ahead of it');
  await listing(gateway);
  const load = await post(gateway.port, modern('tools/call', { name: 'load', arguments: { name: canary } }), { token: gateway.token });
  assert.equal(load.status, 200);
  const order = await listing(gateway);
  for (const target of devTargets) {
    assert.ok(order.indexOf(target) >= 0 && order.indexOf(target) < order.indexOf(canary), `${target} before the canary ${canary} in ${order.join(' ')}`);
    for (const other of testOnly) assert.ok(order.indexOf(target) < order.indexOf(other), `${target} before ${other} in ${order.join(' ')}`);
  }
});

test('only comb-ranked starts with a usage history: comb and comb-hook have none, and comb-ranked holds exactly the seeded rows', async (t) => {
  const machine = await machineFor(t);
  const { root, suite } = await rankedSuite(t);
  const dirs = new Map<string, string>();
  for (const id of ['comb', 'comb-hook', 'comb-ranked']) dirs.set(id, await setUpArm(t, machine, suite, root, id));
  for (const id of ['comb', 'comb-hook']) {
    const store = await UsageStore.openReadOnly(path.join(dirs.get(id)!, 'gateway'));
    try {
      assert.equal(store?.count() ?? 0, 0, `${id} starts with no history`);
    } finally {
      store?.close();
    }
  }
  const ranked = await UsageStore.openReadOnly(path.join(dirs.get('comb-ranked')!, 'gateway'));
  assert.ok(ranked);
  try {
    assert.equal(ranked.count(), rankedHistoryRows(suite).length);
    assert.ok(ranked.count() > 0);
  } finally {
    ranked.close();
  }
});

test('comb-ranked needs the prompt hook like comb-hook, and a suite with a dev task that has a target', async (t) => {
  const machine = await machineFor(t);
  const { suite } = await rankedSuite(t);
  const adapter = adapterFor('comb-ranked');
  assert.deepEqual(adapter.availability('claude', bins(machine), armOptions(machine), suite), { ok: true });
  const codex = adapter.availability('codex', bins(machine), armOptions(machine), suite);
  assert.equal(codex.ok, false);
  const noDev: Suite = { ...suite, tasks: suite.tasks.map((task) => (task.split === 'dev' ? { ...task, target: null } : task)) };
  const empty = adapter.availability('claude', bins(machine), armOptions(machine), noDev);
  assert.equal(empty.ok, false);
  assert.match(String(empty.ok ? '' : empty.reason), /dev/);
});

test('comb-ranked runs through the whole bench on a stand-in host, and the plan counts it', async (t) => {
  const machine = await machineFor(t);
  const dry = bench(machine, ['run', '--host', 'claude', '--arms', 'comb-hook,comb-ranked', '--dry-run', '--json', ...flagsFor(machine)]);
  assert.equal(dry.exit, 0, dry.stderr);
  const plan: unknown = JSON.parse(dry.stdout);
  assert.ok(isRecord(plan) && Array.isArray(plan.arms));
  assert.ok(plan.arms.filter(isRecord).some((arm) => arm.id === 'comb-ranked' && arm.status === 'run'));

  const out = path.join(machine.scratch, 'ranked');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'comb-ranked', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine)], { FAKE_AGENT_RUN_HOOK: '1' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && Array.isArray(manifest.arms));
  assert.ok(manifest.arms.filter(isRecord).some((arm) => arm.id === 'comb-ranked' && arm.status === 'run'));
});

test('--suite v1 names the suite that ships with the package, and the run says which suite it used', async (t) => {
  const machine = await machineFor(t);
  const dry = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--dry-run', '--json', '--suite', 'v1', ...machine.hostFlags]);
  assert.equal(dry.exit, 0, dry.stderr);
  const plan: unknown = JSON.parse(dry.stdout);
  assert.ok(isRecord(plan));
  assert.equal(plan.suite, 'v1');

  const missing = bench(machine, ['run', '--host', 'claude', '--arms', 'native', '--dry-run', '--suite', 'v9', ...machine.hostFlags]);
  assert.equal(missing.exit, 2);
  assert.match(missing.stderr, /Cannot read the suite/);
});

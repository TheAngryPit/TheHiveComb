import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { readRegistry } from '../src/gateway/registry.js';
import { fakeClaudeSource } from './fixtures/fake-claude.js';
import { fakeCodexSource } from './fixtures/fake-codex.js';
import { fakeHermesSource } from './fixtures/fake-hermes.js';
import { callTool } from './fixtures/gateway.js';
import { isRecord } from './fixtures/is-record.js';

const refusingLaunchctl = `#!/bin/sh
if [ "$1" = print ]; then exit 113; fi
if [ "$1" = bootstrap ]; then
  printf 'Bootstrap failed: 5: Input/output error\\n' >&2
  exit 5
fi
exit 2
`;

type Machine = { scratch: string; home: string; gateway: string; agents: string; claudeConfig: string; codexHome: string; port: number; label: string; env: NodeJS.ProcessEnv; hostFlags: string[] };

function unusedPort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address !== null && typeof address === 'object' ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (value: boolean) => { socket.destroy(); resolve(value); };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

const exists = (file: string) => fs.lstat(file).then(() => true, () => false);

async function cleanMachine(t: TestContext): Promise<Machine> {
  const scratch = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'init-')));
  const home = path.join(scratch, 'home');
  const bin = path.join(scratch, 'bin');
  const claudeConfig = path.join(home, '.claude');
  const codexHome = path.join(home, '.codex');
  await Promise.all([bin, claudeConfig, codexHome].map((dir) => fs.mkdir(dir, { recursive: true })));
  await fs.writeFile(path.join(bin, 'launchctl'), refusingLaunchctl, { mode: 0o700 });
  await fs.writeFile(path.join(bin, 'claude'), fakeClaudeSource(process.execPath), { mode: 0o700 });
  await fs.writeFile(path.join(bin, 'codex'), fakeCodexSource(process.execPath), { mode: 0o700 });
  const machine: Machine = {
    scratch, home, claudeConfig, codexHome,
    gateway: path.join(home, '.theangryskills', 'gateway'),
    agents: path.join(home, 'Library', 'LaunchAgents'),
    port: await unusedPort(),
    label: `com.theangryskills.gateway.${path.basename(scratch)}`,
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
    hostFlags: ['--claude-bin', path.join(bin, 'claude'), '--claude-config-dir', claudeConfig, '--codex-bin', path.join(bin, 'codex'), '--codex-home', codexHome],
  };
  t.after(async () => {
    const pidFile = path.join(machine.gateway, 'init-gateway.pid');
    const pid = Number(await fs.readFile(pidFile, 'utf8').catch(() => ''));
    if (Number.isInteger(pid) && pid > 0) { try { process.kill(pid); } catch { } }
    await fs.rm(scratch, { recursive: true, force: true });
  });
  return machine;
}

function init(machine: Machine, extra: string[] = [], json = true) {
  const child = spawnSync(process.execPath, [path.join(import.meta.dirname, '../src/cli.js'), 'init',
    '--gateway-dir', machine.gateway, '--port', String(machine.port), '--label', machine.label, '--launch-agents-dir', machine.agents,
    ...machine.hostFlags, ...extra, ...(json ? ['--json'] : [])], { cwd: machine.scratch, encoding: 'utf8', timeout: 60_000, env: machine.env });
  return { exit: child.status, stdout: child.stdout, stderr: child.stderr };
}

function report(stdout: string): Record<string, unknown> {
  const body: unknown = JSON.parse(stdout);
  assert.ok(isRecord(body), stdout);
  return body;
}

function field(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) current = isRecord(current) ? current[key] : undefined;
  return current;
}

async function loadWithInstalledToken(machine: Machine, host: string, query: string): Promise<string | null> {
  const token = (await fs.readFile(path.join(machine.gateway, 'installs', `${host}.token`), 'utf8')).trim();
  const found = await callTool(machine.port, token, 'search', { query, limit: 3 });
  const handle = field(found.json, 'result', 'structuredContent', 'candidates');
  const first: unknown = Array.isArray(handle) ? handle[0] : null;
  if (!isRecord(first) || typeof first.handle !== 'string') return null;
  const loaded = await callTool(machine.port, token, 'load', { handle: first.handle });
  return field(loaded.json, 'result', 'structuredContent', 'status') === 'ok' ? String(field(loaded.json, 'result', 'structuredContent', 'name')) : null;
}

test('init on a clean machine starts a gateway, makes the sample vault, connects Claude Code and Codex, and proves a skill loads', async (t) => {
  const machine = await cleanMachine(t);
  const run = init(machine);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const body = report(run.stdout);
  assert.equal(body.status, 'ok', run.stdout);
  const vault = field(body, 'vault', 'root');
  assert.equal(field(body, 'vault', 'created'), true);
  assert.equal(typeof vault, 'string');
  assert.equal(await exists(path.join(String(vault), 'meeting-checklist', 'SKILL.md')), true);
  assert.equal(field(body, 'gateway', 'mode'), 'background', 'launchd refused, so init runs the gateway itself');
  assert.match(String(field(body, 'gateway', 'note')), /v2 gateway serve --gateway-dir/);
  assert.equal(await answers(machine.port), true, 'the gateway is still running after init exits');
  assert.equal(field(body, 'hosts', 'claude', 'status'), 'connected', run.stdout);
  assert.equal(field(body, 'hosts', 'codex', 'status'), 'connected', run.stdout);
  assert.equal(field(body, 'check', 'loaded'), 'meeting-checklist', run.stdout);
  assert.equal(await loadWithInstalledToken(machine, 'claude', 'meeting checklist'), 'meeting-checklist', 'Claude Code\'s own token loads the skill');
  assert.equal(await loadWithInstalledToken(machine, 'codex', 'meeting checklist'), 'meeting-checklist', 'Codex\'s own token loads the skill');
});

test('init run a second time changes nothing and still proves the skill loads, and its summary is plain text without --json', async (t) => {
  const machine = await cleanMachine(t);
  const first = report(init(machine).stdout);
  const again = init(machine, [], false);
  assert.equal(again.exit, 0, again.stdout + again.stderr);
  assert.doesNotMatch(again.stdout, /^\{/);
  assert.match(again.stdout, /already running/i);
  assert.match(again.stdout, /Claude Code\s+already connected/);
  assert.match(again.stdout, /Codex\s+already connected/);
  assert.match(again.stdout, /meeting-checklist/);
  const third = report(init(machine).stdout);
  assert.equal(field(third, 'vault', 'root'), field(first, 'vault', 'root'));
  assert.equal(field(third, 'vault', 'created'), false);
  assert.equal(field(third, 'gateway', 'mode'), 'already_running');
  assert.equal(field(third, 'hosts', 'claude', 'status'), 'already_connected');
  assert.equal(field(third, 'check', 'loaded'), 'meeting-checklist');
});

test('init --dry-run shows the plan and writes nothing', async (t) => {
  const machine = await cleanMachine(t);
  const run = init(machine, ['--dry-run']);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const body = report(run.stdout);
  assert.equal(body.status, 'preview');
  assert.equal(field(body, 'vault', 'created'), false);
  assert.match(String(field(body, 'vault', 'plan')), /sample vault/);
  assert.equal(field(body, 'gateway', 'mode'), 'would_start');
  assert.equal(field(body, 'hosts', 'claude', 'status'), 'would_connect');
  assert.equal(await exists(path.join(machine.home, '.theangryskills')), false, 'no gateway folder or vault');
  assert.equal(await exists(machine.agents), false, 'no login agent');
  assert.deepEqual(await fs.readdir(machine.claudeConfig), [], 'Claude Code is untouched');
  assert.equal(await answers(machine.port), false, 'no gateway started');
});

test('init uses the vault it is given, and without a host to connect it says so and fails', async (t) => {
  const machine = await cleanMachine(t);
  const vault = path.join(machine.scratch, 'my vault');
  await fs.mkdir(path.join(vault, 'alpha-design'), { recursive: true });
  await fs.writeFile(path.join(vault, 'alpha-design', 'SKILL.md'), '---\nname: alpha-design\ndescription: Polish landing page typography and layout\n---\n# alpha-design\n');
  const run = init(machine, ['--vault-root', vault, '--hosts', 'none']);
  assert.equal(run.exit, 1, run.stdout + run.stderr);
  const body = report(run.stdout);
  assert.equal(body.reason, 'no_host_connected');
  assert.equal(field(body, 'vault', 'root'), vault);
  assert.equal(field(body, 'check', 'loaded'), 'alpha-design');
  assert.equal(await exists(path.join(machine.home, '.theangryskills', 'sample-vault')), false);
  assert.deepEqual(await fs.readdir(machine.claudeConfig), [], 'Claude Code is untouched');
});

test('init finds Codex anywhere on PATH, not only in the usual install folders', async (t) => {
  const machine = await cleanMachine(t);
  machine.hostFlags = machine.hostFlags.filter((flag, i, all) => flag !== '--codex-bin' && all[i - 1] !== '--codex-bin');
  const run = init(machine, ['--hosts', 'codex']);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const body = report(run.stdout);
  assert.equal(field(body, 'hosts', 'codex', 'status'), 'connected', run.stdout);
  assert.equal(field(body, 'hosts', 'codex', 'bin'), path.join(machine.scratch, 'bin', 'codex'));
});

test('init refuses a mismatched vault and its switch command re-enrolls only Codex in the requested vault', async (t) => {
  const machine = await cleanMachine(t);
  machine.gateway = path.join(machine.scratch, 'gateway state');
  machine.agents = path.join(machine.scratch, 'login agents');
  const codexBin = path.join(machine.scratch, 'custom Codex');
  const codexHome = path.join(machine.scratch, 'Codex home');
  await fs.rename(path.join(machine.scratch, 'bin', 'codex'), codexBin);
  await fs.mkdir(codexHome);
  const hostFlags = ['--hosts', 'codex', '--codex-bin', codexBin, '--codex-home', codexHome];
  const first = init(machine, hostFlags);
  assert.equal(first.exit, 0, first.stdout + first.stderr);
  const oldVault = field(report(first.stdout), 'vault', 'root');
  const vault = path.join(machine.scratch, "team's other vault");
  await fs.mkdir(path.join(vault, 'alpha-design'), { recursive: true });
  await fs.writeFile(path.join(vault, 'alpha-design', 'SKILL.md'), '---\nname: alpha-design\ndescription: Polish landing page typography and layout\n---\n# alpha-design\n');
  const run = init(machine, [...hostFlags, '--vault-root', vault]);
  assert.equal(run.exit, 1, run.stdout + run.stderr);
  const body = report(run.stdout);
  assert.equal(field(body, 'hosts', 'codex', 'status'), 'failed', run.stdout);
  assert.equal(field(body, 'hosts', 'codex', 'reason'), 'connected_to_another_vault');
  const [before] = await readRegistry(machine.gateway);
  assert.equal(before?.vault_root, oldVault);
  assert.equal(await loadWithInstalledToken(machine, 'codex', 'meeting checklist'), 'meeting-checklist');

  const next = field(body, 'hosts', 'codex', 'next');
  assert.equal(typeof next, 'string');
  const advice = String(next).split('. To switch it: ')[1];
  assert.ok(advice, String(next));
  const switched = spawnSync('/bin/sh', ['-c', `thehivecomb() { "$fixture_node" "$fixture_cli" "$@"; }
${advice}`], {
    cwd: machine.scratch, encoding: 'utf8', timeout: 60_000,
    env: { ...machine.env, fixture_node: process.execPath, fixture_cli: path.join(import.meta.dirname, '../src/cli.js') },
  });
  assert.equal(switched.status, 0, switched.stdout + switched.stderr);
  const replies = switched.stdout.trimEnd().split('\n').map(report);
  assert.equal(replies.length, 2, switched.stdout);
  assert.equal(replies[0]?.reason, 'uninstalled');
  assert.equal(field(replies[1], 'hosts', 'codex', 'status'), 'connected');
  assert.equal(field(replies[1], 'check', 'loaded'), 'alpha-design');
  const after = await readRegistry(machine.gateway);
  assert.deepEqual(after.map(({ host, vault_root }) => [host, vault_root]), [['codex', vault]]);
  assert.notEqual(after[0]?.id, before?.id);
  assert.equal(await loadWithInstalledToken(machine, 'codex', 'landing page'), 'alpha-design');
});

test('init given a vault folder that does not exist says so in JSON and starts nothing', async (t) => {
  const machine = await cleanMachine(t);
  const run = init(machine, ['--vault-root', path.join(machine.scratch, 'no such vault')]);
  assert.equal(run.exit, 1, run.stdout + run.stderr);
  const body = report(run.stdout);
  assert.equal(body.status, 'failed');
  assert.equal(body.reason, 'vault_root_not_found');
  assert.equal(await answers(machine.port), false, 'no gateway started');
});

test('the install command init suggests for Hermes finds the Hermes it saw on PATH', async (t) => {
  const machine = await cleanMachine(t);
  const hermes = path.join(machine.scratch, 'bin', 'hermes');
  await fs.writeFile(hermes, fakeHermesSource(process.execPath), { mode: 0o700 });
  const run = init(machine, ['--hosts', 'codex']);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const next = String(field(report(run.stdout), 'hosts', 'hermes', 'next'));
  assert.match(next, /--hermes-bin/, next);
  const preview = spawnSync('/bin/sh', ['-c', `thehivecomb() { "$fixture_node" "$fixture_cli" "$@"; }
${next.replace(/ --apply$/, '')}`], {
    cwd: machine.scratch, encoding: 'utf8', timeout: 60_000,
    env: { ...machine.env, fixture_node: process.execPath, fixture_cli: path.join(import.meta.dirname, '../src/cli.js') },
  });
  assert.doesNotMatch(preview.stdout, /hermes_not_found/, preview.stdout + preview.stderr);
  assert.equal(report(preview.stdout).status, 'preview', preview.stdout);
});

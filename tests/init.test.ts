import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { readRegistry, revokeHarness } from '../src/gateway/registry.js';
import { UsageStore } from '../src/gateway/usage.js';
import { fakeClaudeSource } from './fixtures/fake-claude.js';
import { fakeCodexSource } from './fixtures/fake-codex.js';
import { fakeHermesSource } from './fixtures/fake-hermes.js';
import { fakeOpenclawSource } from './fixtures/fake-openclaw.js';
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
  await fs.writeFile(path.join(bin, 'hermes'), fakeHermesSource(process.execPath), { mode: 0o700 });
  await fs.writeFile(path.join(bin, 'openclaw'), fakeOpenclawSource(process.execPath), { mode: 0o700 });
  const machine: Machine = {
    scratch, home, claudeConfig, codexHome,
    gateway: path.join(home, '.theangryskills', 'gateway'),
    agents: path.join(home, 'Library', 'LaunchAgents'),
    port: await unusedPort(),
    label: `com.theangryskills.gateway.${path.basename(scratch)}`,
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, FAKE_CLAUDE_LOG: path.join(scratch, 'claude.log'), FAKE_CODEX_LOG: path.join(scratch, 'codex.log') },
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

test('init does not report Claude connected on the first install unless its status command proves Connected', async (t) => {
  for (const [label, status, exit] of [
    ['Disconnected', 'Disconnected', 0],
    ['unknown status', null, 0],
    ['nonzero command with Connected output', '✔ Connected', 9],
  ] as const) {
    await t.test(label, async (subtest) => {
      const machine = await cleanMachine(subtest);
      machine.env.FAKE_CLAUDE_STATUS = status ?? '';
      machine.env.FAKE_CLAUDE_GET_EXIT = String(exit);
      const run = init(machine);
      assert.equal(run.exit, 1, run.stdout + run.stderr);
      const body = report(run.stdout);
      assert.equal(body.status, 'degraded', run.stdout);
      assert.equal(field(body, 'hosts', 'claude', 'status'), 'failed', run.stdout);
      assert.equal(field(body, 'hosts', 'claude', 'reason'), 'installed_gateway_unreachable', run.stdout);
    });
  }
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
  assert.match(String(first.privacy), /prompt.*local gateway.*TypeSafe.*skill/);
  assert.ok(again.stdout.includes(String(first.privacy)));
  const third = report(init(machine).stdout);
  assert.equal(field(third, 'vault', 'root'), field(first, 'vault', 'root'));
  assert.equal(field(third, 'vault', 'created'), false);
  assert.equal(field(third, 'gateway', 'mode'), 'already_running');
  assert.equal(field(third, 'hosts', 'claude', 'status'), 'already_connected');
  assert.equal(field(third, 'check', 'loaded'), 'meeting-checklist');
});

test('a repeat dry run records no usage and never claims a live host connection', async (t) => {
  const machine = await cleanMachine(t);
  assert.equal(init(machine).exit, 0);
  const store = await UsageStore.openReadOnly(machine.gateway);
  assert.ok(store);
  t.after(() => store.close());
  const activity = store.count();
  const calls = () => Promise.all(['claude', 'codex'].map((host) => fs.readFile(path.join(machine.scratch, `${host}.log`), 'utf8')));
  const before = await calls();
  const preview = report(init(machine, ['--dry-run']).stdout);
  assert.equal(store.count(), activity, 'preview does not issue a load with the installed identity');
  assert.equal(field(preview, 'check', 'status'), 'skipped');
  assert.equal(preview.privacy, undefined);
  assert.equal(field(preview, 'check', 'query'), 'meeting checklist');
  assert.deepEqual(await calls(), before);
  for (const host of ['claude', 'codex']) assert.equal(field(preview, 'hosts', host, 'status'), 'unverified');
});

test('a dry run with an existing vault can plan a fresh Codex install without starting Codex', async (t) => {
  const machine = await cleanMachine(t);
  const vault = path.join(machine.scratch, 'existing vault');
  await fs.mkdir(path.join(vault, 'brief'), { recursive: true });
  await fs.writeFile(path.join(vault, 'brief', 'SKILL.md'), '---\nname: brief\ndescription: Write a short brief\n---\n# Brief\n');
  const preview = report(init(machine, ['--dry-run', '--vault-root', vault, '--hosts', 'codex']).stdout);
  assert.equal(field(preview, 'check', 'query'), 'brief');
  const plain = init(machine, ['--dry-run', '--vault-root', vault, '--hosts', 'codex'], false);
  assert.match(plain.stdout, /would search "brief" and load the top match/);
  assert.equal(field(preview, 'hosts', 'codex', 'status'), 'would_connect', JSON.stringify(preview));
  assert.equal(await exists(path.join(machine.scratch, 'codex.log')), false);
  assert.equal(await exists(machine.gateway), false);
  assert.deepEqual(await fs.readdir(machine.codexHome), []);
});

test('Claude reporting Disconnected cannot pass as Connected on repeat init', async (t) => {
  const machine = await cleanMachine(t);
  assert.equal(init(machine, ['--hosts', 'claude']).exit, 0);
  machine.env.FAKE_CLAUDE_STATUS = 'Disconnected';
  const checked = init(machine, ['--hosts', 'claude']);
  assert.equal(checked.exit, 1, checked.stdout);
  assert.equal(field(report(checked.stdout), 'hosts', 'claude', 'reason'), 'host_registration_unavailable');
});

test('init does not report a host ready when its installed harness was revoked', async (t) => {
  const machine = await cleanMachine(t);
  const first = report(init(machine).stdout);
  const entries = await readRegistry(machine.gateway);
  for (const host of ['claude', 'codex']) {
    const entry = entries.find((candidate) => candidate.host === host);
    assert.ok(entry);
    assert.equal(await revokeHarness(machine.gateway, entry.id), true);
  }

  const claudeCalls = await fs.readFile(path.join(machine.scratch, 'claude.log'), 'utf8');
  const codexCalls = await fs.readFile(path.join(machine.scratch, 'codex.log'), 'utf8');
  const preview = report(init(machine, ['--dry-run']).stdout);
  assert.equal(field(preview, 'hosts', 'claude', 'status'), 'failed');
  assert.equal(field(preview, 'hosts', 'claude', 'reason'), 'gateway_registration_missing');
  assert.equal(field(preview, 'hosts', 'codex', 'status'), 'failed');
  assert.equal(field(preview, 'hosts', 'codex', 'reason'), 'gateway_registration_missing');
  assert.equal(field(preview, 'status'), 'preview');
  assert.equal(await fs.readFile(path.join(machine.scratch, 'claude.log'), 'utf8'), claudeCalls);
  assert.equal(await fs.readFile(path.join(machine.scratch, 'codex.log'), 'utf8'), codexCalls);

  const beforeCodex = await fs.readFile(path.join(machine.codexHome, 'config.toml'), 'utf8');
  const beforeClaude = await fs.readFile(path.join(machine.claudeConfig, '.claude.json'), 'utf8');
  const again = init(machine);
  assert.equal(again.exit, 1, again.stdout + again.stderr);
  const body = report(again.stdout);
  assert.equal(field(body, 'hosts', 'claude', 'status'), 'failed', again.stdout);
  assert.equal(field(body, 'hosts', 'claude', 'reason'), 'gateway_registration_missing');
  assert.equal(field(body, 'hosts', 'codex', 'status'), 'failed', again.stdout);
  assert.equal(field(body, 'hosts', 'codex', 'reason'), 'gateway_registration_missing');
  assert.match(String(field(body, 'hosts', 'codex', 'next')), /--codex-home/);
  assert.match(String(field(body, 'hosts', 'claude', 'next')), /--claude-config-dir/);
  assert.match(String(field(body, 'hosts', 'claude', 'next')), /--claude-bin/);
  assert.equal(await fs.readFile(path.join(machine.codexHome, 'config.toml'), 'utf8'), beforeCodex, 'init leaves the stale Codex registration unchanged');
  assert.equal(await fs.readFile(path.join(machine.claudeConfig, '.claude.json'), 'utf8'), beforeClaude, 'init leaves the stale Claude registration unchanged');
  assert.deepEqual(await readRegistry(machine.gateway), []);
  assert.equal(field(first, 'status'), 'ok');
});

test('init reports missing host registrations and broken host configuration without overwriting either home', async (t) => {
  const machine = await cleanMachine(t);
  const initial = init(machine);
  assert.equal(initial.exit, 0, initial.stdout + initial.stderr);
  const claudeConfig = path.join(machine.claudeConfig, '.claude.json');
  const parsed: unknown = JSON.parse(await fs.readFile(claudeConfig, 'utf8'));
  assert.ok(isRecord(parsed));
  const config = parsed;
  const mcpServers = config.mcpServers;
  assert.ok(isRecord(mcpServers));
  delete mcpServers['theangry-skills'];
  await fs.writeFile(claudeConfig, JSON.stringify(config));
  const codexConfig = path.join(machine.codexHome, 'config.toml');
  await fs.writeFile(codexConfig, '[mcp_servers.theangry-skills\n');

  const run = init(machine);
  assert.equal(run.exit, 1, run.stdout + run.stderr);
  const body = report(run.stdout);
  assert.equal(field(body, 'hosts', 'claude', 'reason'), 'host_registration_missing');
  assert.equal(field(body, 'hosts', 'codex', 'reason'), 'codex_config_invalid');
  assert.match(String(field(body, 'hosts', 'claude', 'next')), /--claude-config-dir/);
  assert.match(String(field(body, 'hosts', 'claude', 'next')), /--claude-bin/);
  assert.match(String(field(body, 'hosts', 'codex', 'next')), /--codex-home/);
  assert.match(String(field(body, 'hosts', 'codex', 'next')), /--codex-bin/);
  assert.equal(await fs.readFile(claudeConfig, 'utf8'), JSON.stringify(config), 'init leaves Claude config as found');
  assert.equal(await fs.readFile(codexConfig, 'utf8'), '[mcp_servers.theangry-skills\n', 'init leaves broken Codex config as found');
});

test('init reports missing installed tokens without restoring them during a repeat run', async (t) => {
  const machine = await cleanMachine(t);
  const initial = init(machine);
  assert.equal(initial.exit, 0, initial.stdout + initial.stderr);
  const claudeToken = path.join(machine.gateway, 'installs', 'claude.token');
  const codexToken = path.join(machine.gateway, 'installs', 'codex.token');
  await Promise.all([fs.unlink(claudeToken), fs.unlink(codexToken)]);
  const claudeConfig = await fs.readFile(path.join(machine.claudeConfig, '.claude.json'), 'utf8');
  const codexConfig = await fs.readFile(path.join(machine.codexHome, 'config.toml'), 'utf8');

  const run = init(machine);
  assert.equal(run.exit, 1, run.stdout + run.stderr);
  const body = report(run.stdout);
  for (const host of ['claude', 'codex']) {
    assert.equal(field(body, 'hosts', host, 'status'), 'failed', run.stdout);
    assert.equal(field(body, 'hosts', host, 'reason'), 'host_token_missing_or_changed');
    assert.match(String(field(body, 'hosts', host, 'next')), new RegExp(`--${host}-bin`));
  }
  assert.equal(await exists(claudeToken), false);
  assert.equal(await exists(codexToken), false);
  assert.equal(await fs.readFile(path.join(machine.claudeConfig, '.claude.json'), 'utf8'), claudeConfig);
  assert.equal(await fs.readFile(path.join(machine.codexHome, 'config.toml'), 'utf8'), codexConfig);
});

test('init preserves an existing home when a repeat run selects another one', async (t) => {
  const machine = await cleanMachine(t);
  const first = init(machine, ['--hosts', 'codex']);
  assert.equal(first.exit, 0, first.stdout + first.stderr);
  const previous = await fs.readFile(path.join(machine.codexHome, 'config.toml'), 'utf8');
  const newHome = path.join(machine.scratch, 'new Codex home');

  const run = init(machine, ['--hosts', 'codex', '--codex-home', newHome]);
  assert.equal(run.exit, 1, run.stdout + run.stderr);
  const body = report(run.stdout);
  assert.equal(field(body, 'hosts', 'codex', 'reason'), 'codex_home_mismatch');
  const next = String(field(body, 'hosts', 'codex', 'next'));
  assert.match(next, /--codex-home/);
  assert.ok(next.includes(machine.codexHome));
  assert.doesNotMatch(next, /gateway uninstall/);
  assert.equal(await fs.readFile(path.join(machine.codexHome, 'config.toml'), 'utf8'), previous);
  assert.equal(await exists(newHome), false);
});

test('init proves a gateway before changing either host when another process owns the selected port', async (t) => {
  const machine = await cleanMachine(t);
  const server = spawn(process.execPath, ['-e', 'require("node:http").createServer((request, response) => { request.resume(); response.writeHead(401, { "content-length": "0", connection: "close" }); response.end(); }).listen(Number(process.argv[1]), "127.0.0.1", () => process.stdout.write("ready\\n"))', String(machine.port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise<void>((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', (code) => reject(new Error(`foreign listener exited with ${code}: ${server.stderr}`)));
  });
  t.after(() => { server.kill(); });

  const preview = report(init(machine, ['--dry-run']).stdout);
  assert.equal(field(preview, 'gateway', 'mode'), 'unverified');
  assert.equal(field(preview, 'status'), 'preview');
  assert.equal(field(preview, 'hosts', 'claude', 'status'), 'unverified');
  assert.equal(field(preview, 'hosts', 'codex', 'status'), 'unverified');
  assert.equal(await exists(path.join(machine.home, '.claude.json')), false);
  assert.equal(await exists(path.join(machine.codexHome, 'config.toml')), false);

  const run = init(machine);
  assert.equal(run.exit, 1, run.stdout + run.stderr);
  const body = report(run.stdout);
  assert.equal(body.reason, 'check_failed', run.stdout);
  assert.equal(field(body, 'check', 'reason'), 'port_answers_for_another_gateway');
  assert.equal(field(body, 'hosts', 'claude'), undefined);
  assert.equal(field(body, 'hosts', 'codex'), undefined);
  assert.equal(await exists(path.join(machine.gateway, 'installs', 'claude.json')), false);
  assert.equal(await exists(path.join(machine.gateway, 'installs', 'codex.json')), false);
  assert.deepEqual(await readRegistry(machine.gateway), []);
  assert.equal(await exists(path.join(machine.home, '.claude.json')), false);
  assert.equal(await exists(path.join(machine.codexHome, 'config.toml')), false);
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
  assert.equal(await exists(path.join(machine.scratch, 'claude.log')), false, 'Claude CLI was not run');
  assert.equal(await exists(path.join(machine.scratch, 'codex.log')), false, 'Codex CLI was not run');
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

test('empty vault stops preview and install before any gateway or host changes', async (t) => {
  const machine = await cleanMachine(t);
  const vault = path.join(machine.scratch, 'empty');
  await fs.mkdir(vault);
  for (const flags of [['--dry-run'], []]) {
    const run = init(machine, [...flags, '--vault-root', vault]);
    assert.equal(run.exit, 1, run.stdout);
    const body = report(run.stdout);
    assert.equal(body.status, 'failed');
    assert.equal(field(body, 'check', 'reason'), 'vault_has_no_skills');
    assert.match(String(body.next), /SKILL\.md/);
    assert.deepEqual(body.hosts, {});
    assert.equal(await exists(machine.gateway), false);
    assert.equal(await answers(machine.port), false);
  }
});

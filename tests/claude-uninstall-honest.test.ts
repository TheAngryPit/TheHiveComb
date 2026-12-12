import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { shellQuote } from '../src/gateway/router-skill.js';
import { fakeClaudeSource } from './fixtures/fake-claude.js';
import { isRecord } from './fixtures/is-record.js';

async function closedPort(): Promise<number> {
  await using server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return address.port;
}

type Setup = { run: (verb: 'install' | 'uninstall', fail?: string) => Record<string, unknown>; registered: () => Promise<boolean>; receipt: () => Promise<boolean>; forget: () => Promise<void>; bin: string; gateway: string; claudeHome: string; replaceRegistrations: (servers: Record<string, string>) => Promise<void> };

async function installedClaude(t: TestContext): Promise<Setup> {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'claude uninstall ')));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const vault = path.join(base, 'vault');
  await fs.mkdir(path.join(vault, 'one'), { recursive: true });
  await fs.writeFile(path.join(vault, 'one', 'SKILL.md'), '---\nname: one\ndescription: One skill\n---\nbody\n');
  const claudeHome = path.join(base, 'claude-home');
  await fs.mkdir(claudeHome);
  const bin = path.join(base, 'claude');
  await fs.writeFile(bin, fakeClaudeSource(process.execPath), { mode: 0o755 });
  const gateway = path.join(base, 'gateway');
  const port = await closedPort();
  const common = ['--target', 'claude', '--gateway-dir', gateway, '--claude-config-dir', claudeHome, '--claude-bin', bin];
  const run = (verb: 'install' | 'uninstall', fail = '') => {
    const args = verb === 'install' ? [...common, '--vault-root', vault, '--port', String(port), '--apply'] : common;
    const child = spawnSync(process.execPath, ['dist/src/cli.js', 'v2', 'gateway', verb, ...args, '--json'], { encoding: 'utf8', env: { ...process.env, FAKE_CLAUDE_FAIL: fail } });
    const body: unknown = JSON.parse(child.stdout);
    assert.ok(isRecord(body), child.stdout);
    return body;
  };
  const configFile = path.join(claudeHome, '.claude.json');
  const registered = async () => (await fs.readFile(configFile, 'utf8').catch(() => '{}')).includes('theangry-skills');
  const receipt = () => fs.stat(path.join(gateway, 'installs', 'claude.json')).then(() => true, () => false);
  const forget = () => fs.writeFile(configFile, '{}');
  const replaceRegistrations = (servers: Record<string, string>) => fs.writeFile(configFile, JSON.stringify({ mcpServers: Object.fromEntries(Object.entries(servers).map(([name, url]) => [name, { type: 'http', url }])) }));
  const installed = run('install');
  assert.ok(typeof installed.harness_id === 'string', JSON.stringify(installed));
  assert.equal(await registered(), true);
  return { run, registered, receipt, forget, bin, gateway, claudeHome, replaceRegistrations };
}

test('a Claude Code uninstall that cannot read the registration does not say it is uninstalled, and a retry finishes', async (t) => {
  const claude = await installedClaude(t);
  const first = claude.run('uninstall', 'get');
  assert.notEqual(first.reason, 'uninstalled', JSON.stringify(first));
  assert.notEqual(first.status, 'ok', JSON.stringify(first));
  assert.equal(first.reason, 'mcp_server_unconfirmed');
  assert.match(String(first.next), /claude mcp remove theangry-skills --scope user/);
  assert.equal(await claude.registered(), true, 'the registration is still in Claude Code\'s config');
  assert.equal(await claude.receipt(), true, 'the receipt stays, so the next uninstall can finish');
  const retry = claude.run('uninstall');
  assert.equal(retry.reason, 'uninstalled', JSON.stringify(retry));
  assert.equal(await claude.registered(), false);
  assert.equal(await claude.receipt(), false);
});

test('a Claude Code uninstall that cannot read the registration or the server list stays unconfirmed', async (t) => {
  const claude = await installedClaude(t);
  const first = claude.run('uninstall', 'get,list');
  assert.equal(first.reason, 'mcp_server_unconfirmed', JSON.stringify(first));
  assert.equal(await claude.registered(), true);
  assert.equal(await claude.receipt(), true);
});

test('a Claude Code uninstall finishes when only other servers with a similar name or URL are registered', async (t) => {
  const claude = await installedClaude(t);
  await claude.replaceRegistrations({ 'theangry-skills-staging': 'http://127.0.0.1:1/mcp', 'notes': 'http://127.0.0.1:1/theangry-skills' });
  const result = claude.run('uninstall', 'get');
  assert.equal(result.reason, 'uninstalled', JSON.stringify(result));
  assert.ok(Array.isArray(result.removed) && result.removed.includes('mcp_server_already_gone'), JSON.stringify(result));
  assert.equal(await claude.receipt(), false);
});

test('the rerun command an unconfirmed Claude Code uninstall prints names the same claude binary', async (t) => {
  const claude = await installedClaude(t);
  const first = claude.run('uninstall', 'get');
  assert.equal(first.reason, 'mcp_server_unconfirmed', JSON.stringify(first));
  const expected = `thehivecomb v2 gateway uninstall --target claude --gateway-dir ${shellQuote(claude.gateway)} --claude-config-dir ${shellQuote(claude.claudeHome)} --claude-bin ${shellQuote(claude.bin)} --json`;
  assert.ok(String(first.next).includes(expected), String(first.next));
});

test('a Claude Code uninstall still finishes when the person already removed the registration', async (t) => {
  const claude = await installedClaude(t);
  await claude.forget();
  const result = claude.run('uninstall', 'get');
  assert.equal(result.reason, 'uninstalled', JSON.stringify(result));
  assert.ok(Array.isArray(result.removed) && result.removed.includes('mcp_server_already_gone'), JSON.stringify(result));
  assert.equal(await claude.receipt(), false);
});

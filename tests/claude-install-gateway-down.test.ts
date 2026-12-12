import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { shellQuote } from '../src/gateway/router-skill.js';
import { fakeClaudeSource } from './fixtures/fake-claude.js';
import { cli } from './fixtures/gateway.js';

async function closedPort(): Promise<number> {
  await using server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return address.port;
}

test('an install whose MCP server cannot connect because the gateway is down is degraded, and says to start it', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'claude-down-')));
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

  const reply = cli(['install', '--target', 'claude', '--gateway-dir', gateway, '--vault-root', vault, '--port', String(port),
    '--claude-config-dir', claudeHome, '--claude-bin', bin, '--apply']);
  assert.equal(reply.body.status, 'degraded', JSON.stringify(reply.body));
  assert.equal(reply.exit, 1);
  assert.match(reply.body.mcp_status, /Failed/);
  assert.ok(reply.body.next.includes(reply.body.serve_command), reply.body.next);
  assert.ok(reply.body.serve_command.includes(`--port ${port}`));
});

test('the hint hook and the serve command run node by its PATH name, which survives a Homebrew upgrade, not the versioned binary', async (t) => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'claude-node-')));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const vault = path.join(base, 'vault');
  await fs.mkdir(path.join(vault, 'one'), { recursive: true });
  await fs.writeFile(path.join(vault, 'one', 'SKILL.md'), '---\nname: one\ndescription: One skill\n---\nbody\n');
  const claudeHome = path.join(base, 'claude-home');
  await fs.mkdir(claudeHome);
  const bin = path.join(base, 'claude');
  await fs.writeFile(bin, fakeClaudeSource(process.execPath), { mode: 0o755 });
  const stable = path.join(base, 'stable bin');
  await fs.mkdir(stable);
  await fs.symlink(await fs.realpath(process.execPath), path.join(stable, 'node'));
  const stableNode = path.join(stable, 'node');

  const child = spawnSync(process.execPath, ['dist/src/cli.js', 'v2', 'gateway', 'install', '--target', 'claude', '--gateway-dir', path.join(base, 'gateway'),
    '--vault-root', vault, '--port', String(await closedPort()), '--claude-config-dir', claudeHome, '--claude-bin', bin, '--apply', '--json'],
  { encoding: 'utf8', env: { ...process.env, PATH: `${stable}${path.delimiter}${process.env.PATH ?? ''}` } });
  const body: unknown = JSON.parse(child.stdout);
  assert.ok(body !== null && typeof body === 'object' && 'serve_command' in body && typeof body.serve_command === 'string', child.stdout);
  assert.ok(body.serve_command.startsWith(`${shellQuote(stableNode)} `), body.serve_command);
  const hooks = await fs.readFile(path.join(claudeHome, 'skills', 'theangry-skills', 'hooks', 'hooks.json'), 'utf8');
  assert.ok(hooks.includes(`"command": "${shellQuote(stableNode)} `), hooks);
});

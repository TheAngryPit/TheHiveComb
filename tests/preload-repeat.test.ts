import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import os from 'node:os';
import { fakeClaudeSource } from './fixtures/fake-claude.js';
import { cli } from './fixtures/gateway.js';
import { prompt, withGateway, writeVault } from './fixtures/preload-env.js';
import { privateKey, type Answering } from './fixtures/system-one.js';

const sure: Answering = { pick: 'alpha-design', p: 0.95, anyFits: 0.95 };

test('two sure prompts in one session preload once, and the second turn gets the ordinary hint', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    const first = await env.hint({ message: prompt, run: 'session-1' });
    assert.equal(first.why, 'preload');
    await env.activations(1);
    const second = await env.hint({ message: prompt, run: 'session-1' });
    assert.equal(second.status, 'ok');
    assert.notEqual(second.why, 'preload');
    assert.doesNotMatch(String(second.text), /ALPHA-BODY-CANARY/, 'the skill text is not added again');
    assert.equal((await env.activations(1)).length, 1, 'no second preload receipt');
  });
});

test('the same prompt in another session preloads', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    await env.hint({ message: prompt, run: 'session-1' });
    await env.activations(1);
    const other = await env.hint({ message: prompt, run: 'session-2' });
    assert.equal(other.why, 'preload');
    const rows = await env.activations(2);
    assert.deepEqual(rows.map((row) => row.run_id), ['session-1', 'session-2']);
  });
});

test('a new revision of the skill preloads again in the same session', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    await env.hint({ message: prompt, run: 'session-1' });
    await env.activations(1);
    await fs.writeFile(path.join(env.vault, 'alpha-design', 'refs', 'guide.md'), 'a changed guide');
    const again = await env.hint({ message: prompt, run: 'session-1' });
    assert.equal(again.why, 'preload');
    const rows = await env.activations(2);
    assert.notEqual(rows[0]!.skill_revision, rows[1]!.skill_revision);
  });
});

test('a skill with a resource over 1 MiB is still preloaded once per session', async () => {
  const big = async ({ vault }: { vault: string }) => {
    await writeVault(vault);
    await fs.mkdir(path.join(vault, 'alpha-design', 'assets'), { recursive: true });
    await fs.writeFile(path.join(vault, 'alpha-design', 'assets', 'font.bin'), Buffer.alloc(2 * 1024 * 1024, 7));
  };
  await withGateway({ answer: sure, preload: true, before: big }, async (env) => {
    assert.equal((await env.hint({ message: prompt, run: 'session-1' })).why, 'preload');
    const [row] = await env.activations(1);
    assert.match(String(row!.skill_revision), /^sha256:[0-9a-f]{64}$/, 'the receipt still names a revision');
    const second = await env.hint({ message: prompt, run: 'session-1' });
    assert.notEqual(second.why, 'preload');
    assert.equal((await env.activations(1)).length, 1);
  });
});

test('setting preload warns when the installed Claude hook sends no run, and names the reinstall command', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'preload-warn-'));
  try {
    const gateway = path.join(base, 'gateway');
    const config = path.join(base, 'claude-config');
    const vault = path.join(base, 'vault');
    const bin = path.join(base, 'claude');
    await writeVault(vault);
    await fs.mkdir(config);
    await fs.writeFile(bin, fakeClaudeSource(process.execPath), { mode: 0o755 });
    const installed = cli(['install', '--target', 'claude', '--gateway-dir', gateway, '--vault-root', vault, '--port', '47123', '--claude-config-dir', config, '--claude-bin', bin, '--apply']);
    assert.equal(installed.body.reason, 'installed_gateway_unreachable');
    const key = await privateKey();
    const fresh = cli(['preload', '--gateway-dir', gateway, '--action', 'set', '--key-file', key]);
    assert.equal(fresh.exit, 0);
    assert.equal(fresh.body.warnings, undefined, 'a current hook sends the run');

    const hook = path.join(config, 'skills', 'theangry-skills', 'hooks', 'hint.mjs');
    await fs.writeFile(hook, (await fs.readFile(hook, 'utf8')).replaceAll('session_id', 'sid'));
    const stale = cli(['preload', '--gateway-dir', gateway, '--action', 'set', '--key-file', key]);
    assert.equal(stale.exit, 0, 'a warning does not refuse the switch');
    assert.equal(stale.body.reason, 'preload_configured');
    assert.equal(stale.body.warnings.length, 1);
    assert.match(stale.body.warnings[0], /claude_hook_without_run/);
    assert.match(stale.body.warnings[0], /install --target claude/);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a preload-only ask for an already preloaded skill is answered no_preload', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    await env.hint({ message: prompt, run: 'session-1' }, 'openclaw');
    await env.activations(1);
    const again = await env.hint({ message: prompt, run: 'session-1', preload: 'only' }, 'openclaw');
    assert.equal(again.status, 'unavailable');
    assert.equal(again.reason, 'no_preload');
  });
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { hashPluginFiles } from '../src/gateway/install-openclaw.js';
import { fakeOpenclawSource } from './fixtures/fake-openclaw.js';
import { startDaemon } from './fixtures/gateway.js';

const files = ['README.md', 'hint.js', 'index.js', 'openclaw.plugin.json', 'package.json', 'skills/skill-vault/SKILL.md'];
type Env = { base: string; gateway: string; state: string; vault: string; bin: string; plugin: string; receipt: string; token: string };

async function withEnv(run: (env: Env) => Promise<void>) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openclaw-upgrade-')));
  const env = { base, gateway: path.join(base, 'gateway'), state: path.join(base, 'openclaw state'), vault: path.join(base, 'vault'), bin: path.join(base, 'openclaw'), plugin: path.join(base, 'gateway/installs/openclaw-plugin'), receipt: path.join(base, 'gateway/installs/openclaw.json'), token: path.join(base, 'gateway/installs/openclaw.token') };
  await fs.mkdir(env.gateway, { mode: 0o700 });
  await fs.mkdir(path.join(env.vault, 'sample-skill'), { recursive: true });
  await fs.writeFile(path.join(env.vault, 'sample-skill/SKILL.md'), '---\nname: sample-skill\ndescription: A sample\n---\nbody\n');
  await fs.writeFile(env.bin, fakeOpenclawSource(process.execPath), { mode: 0o755 });
  try { await run(env); } finally { await fs.rm(base, { recursive: true, force: true }); }
}

function command(env: Env, operation: string, extra: string[] = []) {
  const child = spawnSync(process.execPath, ['dist/src/cli.js', 'v2', 'gateway', operation, '--gateway-dir', env.gateway, ...extra, '--json'], { encoding: 'utf8' });
  return { exit: child.status, body: JSON.parse(child.stdout), stdout: child.stdout };
}
const install = (env: Env) => command(env, 'install', ['--target', 'openclaw', '--openclaw-state-dir', env.state, '--openclaw-bin', env.bin, '--vault-root', env.vault, '--apply']);
const uninstall = (env: Env) => command(env, 'uninstall', ['--target', 'openclaw', '--openclaw-state-dir', env.state, '--openclaw-bin', env.bin]);
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));
const pluginBytes = async (env: Env) => Promise.all(files.map(async (name) => ({ name, bytes: await fs.readFile(path.join(env.plugin, name)) })));
const snapshot = async (env: Env) => ({ config: await fs.readFile(path.join(env.state, 'openclaw.json'), 'utf8'), token: await fs.readFile(env.token, 'utf8'), identity: (await readJson(env.receipt)).harness_id });

async function oldPlugin(env: Env) {
  const pkg = path.join(env.plugin, 'package.json');
  const old = await readJson(pkg);
  old.version = '0.1.0-beta.4';
  await fs.writeFile(pkg, `${JSON.stringify(old, null, 2)}\n`);
  const receipt = await readJson(env.receipt);
  receipt.plugin_sha256 = hashPluginFiles(await pluginBytes(env));
  await fs.writeFile(env.receipt, JSON.stringify(receipt));
  return pluginBytes(env);
}

async function serve(env: Env) {
  const daemon = await startDaemon(env.gateway);
  daemon.child.kill('SIGTERM');
  await new Promise<void>((resolve) => daemon.child.once('exit', () => resolve()));
}

test('startup upgrades an owned plugin, rollback persists across restarts, and a manual update restores the current bundle', async () => {
  await withEnv(async (env) => {
    const installed = install(env);
    assert.equal(installed.exit, 0, installed.stdout);
    const configPath = path.join(env.state, 'openclaw.json');
    const config = await readJson(configPath);
    config.plugins.entries['theangry-skills'].config.hint = true;
    await fs.writeFile(configPath, JSON.stringify(config));
    const before = await snapshot(env);
    const old = await oldPlugin(env);
    const current = await Promise.all(files.map(async (name) => ({ name, bytes: await fs.readFile(path.join('integrations/openclaw', name)) })));
    assert.notDeepEqual(old, current);

    await serve(env);
    assert.deepEqual(await pluginBytes(env), current);
    assert.deepEqual(await snapshot(env), before);
    await serve(env);
    assert.deepEqual(await pluginBytes(env), current);

    const preview = command(env, 'plugin-rollback');
    assert.equal(preview.exit, 0, preview.stdout);
    assert.equal(preview.body.status, 'preview');
    assert.deepEqual(await pluginBytes(env), current);
    const rollback = command(env, 'plugin-rollback', ['--apply']);
    assert.equal(rollback.exit, 0, rollback.stdout);
    assert.equal(rollback.body.reason, 'plugin_rolled_back');
    assert.deepEqual(await pluginBytes(env), old);
    assert.deepEqual(await snapshot(env), before);
    await serve(env);
    assert.deepEqual(await pluginBytes(env), old, 'startup respects the rollback');

    const updatePreview = command(env, 'plugin-update');
    assert.equal(updatePreview.exit, 0, updatePreview.stdout);
    assert.equal(updatePreview.body.status, 'preview');
    assert.deepEqual(await pluginBytes(env), old);
    const updated = command(env, 'plugin-update', ['--apply']);
    assert.equal(updated.exit, 0, updated.stdout);
    assert.equal(updated.body.reason, 'plugin_updated');
    assert.deepEqual(await pluginBytes(env), current);
    assert.deepEqual(await snapshot(env), before);
    assert.equal(uninstall(env).body.reason, 'uninstalled');
    await assert.rejects(fs.stat(env.plugin), { code: 'ENOENT' });
    await assert.rejects(fs.stat(env.token), { code: 'ENOENT' });
  });
});

test('startup and manual update refuse a locally changed managed plugin', async () => {
  for (const change of ['edited', 'extra'] as const) {
    await withEnv(async (env) => {
      assert.equal(install(env).exit, 0);
      await oldPlugin(env);
      const changed = path.join(env.plugin, change === 'edited' ? 'index.js' : 'notes.txt');
      await fs.appendFile(changed, '\noperator data\n');
      const bytes = await fs.readFile(changed);
      const pluginBefore = await pluginBytes(env);
      const before = await snapshot(env);
      await serve(env);
      assert.deepEqual(await fs.readFile(changed), bytes, change);
      assert.deepEqual(await pluginBytes(env), pluginBefore, change);
      assert.deepEqual(await snapshot(env), before, change);
      const update = command(env, 'plugin-update', ['--apply']);
      assert.notEqual(update.exit, 0, update.stdout);
      assert.equal(update.body.reason, 'plugin_modified');
      assert.deepEqual(await fs.readFile(changed), bytes, change);
      assert.deepEqual(await pluginBytes(env), pluginBefore, change);
      assert.deepEqual(await snapshot(env), before, change);
    });
  }
});


test('a rolled-back installation can still be uninstalled', async () => {
  await withEnv(async (env) => {
    assert.equal(install(env).exit, 0);
    await oldPlugin(env);
    await serve(env);
    const rollback = command(env, 'plugin-rollback', ['--apply']);
    assert.equal(rollback.body.reason, 'plugin_rolled_back', rollback.stdout);
    const removed = uninstall(env);
    assert.equal(removed.body.reason, 'uninstalled', removed.stdout);
    await assert.rejects(fs.stat(env.plugin), { code: 'ENOENT' });
    await assert.rejects(fs.stat(env.token), { code: 'ENOENT' });
  });
});

test('changed link, concurrent writer and modified backup each block replacement', async () => {
  await withEnv(async (env) => {
    assert.equal(install(env).exit, 0);
    const old = await oldPlugin(env);
    const configPath = path.join(env.state, 'openclaw.json');
    const config = await readJson(configPath);
    await fs.writeFile(configPath, JSON.stringify({ ...config, plugins: { ...config.plugins, load: { paths: [] } } }));
    assert.equal(command(env, 'plugin-update', ['--apply']).body.reason, 'plugin_not_managed');
    await fs.writeFile(configPath, JSON.stringify(config));
    const lock = path.join(env.gateway, 'openclaw-update.lock');
    await fs.writeFile(lock, 'other');
    assert.equal(command(env, 'plugin-update', ['--apply']).body.reason, 'plugin_lock_unavailable');
    assert.deepEqual(await pluginBytes(env), old);
    assert.equal(await fs.readFile(lock, 'utf8'), 'other');
    await fs.unlink(lock);
    await serve(env);
    const next = await pluginBytes(env);
    assert.notDeepEqual(next, old);
    const r = await readJson(env.receipt);
    const backup = path.join(path.dirname(env.plugin), '.openclaw-' + r.harness_id + '-' + r.previous_sha256);
    await fs.writeFile(path.join(backup, 'extra.txt'), 'operator');
    assert.equal(command(env, 'plugin-rollback', ['--apply']).body.reason, 'plugin_backup_changed');
    assert.deepEqual(await pluginBytes(env), next);
    assert.equal(await fs.readFile(path.join(backup, 'extra.txt'), 'utf8'), 'operator');
  });
});

test('restart completes a journaled rollback interrupted between directory renames', async () => {
  await withEnv(async (env) => {
    assert.equal(install(env).exit, 0);
    const old = await oldPlugin(env);
    const before = await snapshot(env);
    await serve(env);
    const r = await readJson(env.receipt);
    assert.ok(r.previous_sha256);
    await fs.writeFile(env.receipt, JSON.stringify({ ...r, pending_sha256: r.previous_sha256, pending_rollback: true }));
    await fs.rename(env.plugin, path.join(path.dirname(env.plugin), '.openclaw-' + r.harness_id + '-' + r.plugin_sha256));
    await serve(env);
    assert.deepEqual(await pluginBytes(env), old);
    assert.deepEqual(await snapshot(env), before);
    assert.equal((await readJson(env.receipt)).pending_sha256, undefined);
    await serve(env);
    assert.deepEqual(await pluginBytes(env), old);
  });
});

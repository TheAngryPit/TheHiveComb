import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { hashPluginFiles } from '../src/gateway/install-openclaw.js';
import { refreshOpenclaw } from '../src/gateway/install-openclaw.js';
import { bloodPluginSafe } from '../src/gateway/blood.js';
import { fakeOpenclawSource } from './fixtures/fake-openclaw.js';
import { startDaemon } from './fixtures/gateway.js';

const files = ['LICENSE', 'README.md', 'hint.js', 'concepts.js', 'literal-compositional.js', 'literal-portuguese.js', 'index.js', 'openclaw.plugin.json', 'package.json', 'skills/skill-vault/SKILL.md'];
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

test('Blood starts only when plugin preview needs no modification', async () => {
  await withEnv(async (env) => {
    const absent = await refreshOpenclaw(env.gateway, 'auto', false);
    assert.equal(absent.reason, 'not_installed');
    assert.equal(bloodPluginSafe(absent), true);
    assert.equal(install(env).exit, 0);
    const current = await refreshOpenclaw(env.gateway, 'auto', false);
    assert.equal(current.reason, 'plugin_current');
    assert.equal(bloodPluginSafe(current), true);
    await oldPlugin(env);
    const old = await pluginBytes(env);
    const pending = await refreshOpenclaw(env.gateway, 'auto', false);
    assert.equal(pending.reason, 'plugin_update_available');
    assert.equal(bloodPluginSafe(pending), false);
    assert.deepEqual(await pluginBytes(env), old);
    await fs.appendFile(path.join(env.plugin, 'index.js'), '\noperator edit\n');
    const changed = await refreshOpenclaw(env.gateway, 'auto', false);
    assert.equal(changed.reason, 'plugin_modified');
    assert.equal(bloodPluginSafe(changed), false);
  });
});

test('packaged gateway uses Node to update an old plugin before starting Blood', { skip: !existsSync('bin/comb-gateway') }, async () => {
  await withEnv(async (env) => {
    assert.equal(install(env).exit, 0);
    const old = await oldPlugin(env);
    const explicit = spawnSync(process.execPath, ['dist/src/cli.js', 'v2', 'gateway', 'serve', '--gateway-dir', env.gateway, '--port', '0', '--engine', 'blood', '--json'], { encoding: 'utf8', timeout: 5_000 });
    assert.equal(explicit.status, 1, explicit.stdout);
    assert.equal(JSON.parse(explicit.stdout).reason, 'blood_plugin_refresh_required');
    assert.deepEqual(await pluginBytes(env), old);
    const first = await startDaemon(env.gateway);
    try {
      const processLine = execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(first.child.pid)], { encoding: 'utf8' });
      assert.doesNotMatch(processLine, /(?:bin|libexec)\/comb-gateway/);
      assert.notDeepEqual(await pluginBytes(env), old);
    } finally {
      first.child.kill('SIGTERM');
      await new Promise<void>((resolve) => first.child.once('exit', () => resolve()));
    }
    const second = await startDaemon(env.gateway);
    try {
      const processLine = execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(second.child.pid)], { encoding: 'utf8' });
      assert.match(processLine, /(?:bin|libexec)\/comb-gateway/);
    } finally {
      second.child.kill('SIGTERM');
      await new Promise<void>((resolve) => second.child.once('exit', () => resolve()));
    }
  });
});

test('local plugin accepts an earlier patch and refuses newer or invalid versions', async () => {
  await withEnv(async (env) => {
    assert.equal(install(env).exit, 0);
    for (const version of ['0.1.0-beta.9', '0.1.0-beta.9.1']) {
      await oldPlugin(env, version);
      assert.equal((await refreshOpenclaw(env.gateway, 'auto', false)).reason, 'plugin_update_available');
    }
    for (const version of ['0.1.0-beta.999.10', '0.1.0-beta.9.01', '0.1.0-alpha.1']) {
      const before = await oldPlugin(env, version);
      assert.equal((await refreshOpenclaw(env.gateway, 'auto', true)).reason, 'plugin_version_conflict');
      assert.deepEqual(await pluginBytes(env), before);
    }
  });
});

async function oldPlugin(env: Env, version = '0.1.0-beta.4') {
  const pkg = path.join(env.plugin, 'package.json');
  const old = await readJson(pkg);
  old.version = version;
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


test('updates a previous six-file install to include the standalone licence and can roll back', async () => {
  await withEnv(async (env) => {
    assert.equal(install(env).exit, 0);
    await oldPlugin(env);
    await fs.rm(path.join(env.plugin, 'LICENSE'));
    const previous = await Promise.all(files.filter(name => name !== 'LICENSE').map(async name => ({ name, bytes: await fs.readFile(path.join(env.plugin, name)) })));
    const receipt = await readJson(env.receipt);
    receipt.plugin_sha256 = hashPluginFiles(previous);
    await fs.writeFile(env.receipt, JSON.stringify(receipt));
    const before = await snapshot(env);
    const updated = command(env, 'plugin-update', ['--apply']);
    assert.equal(updated.body.reason, 'plugin_updated', updated.stdout);
    assert.deepEqual(await fs.readFile(path.join(env.plugin, 'LICENSE')), await fs.readFile('LICENSE'));
    const rollback = command(env, 'plugin-rollback', ['--apply']);
    assert.equal(rollback.body.reason, 'plugin_rolled_back', rollback.stdout);
    await assert.rejects(fs.stat(path.join(env.plugin, 'LICENSE')), { code: 'ENOENT' });
    assert.deepEqual(await snapshot(env), before);
  });
});

test('beta.8 seven-file plugin gains new modules and rollback restores its exact contents', async () => {
  await withEnv(async (env) => {
    assert.equal(install(env).exit, 0);
    const added = ['concepts.js', 'literal-compositional.js', 'literal-portuguese.js'];
    for (const name of added) await fs.unlink(path.join(env.plugin, name));
    const pkg = path.join(env.plugin, 'package.json');
    const previousPackage = await readJson(pkg);
    previousPackage.version = '0.1.0-beta.8';
    await fs.writeFile(pkg, `${JSON.stringify(previousPackage, null, 2)}\n`);
    const previous = await Promise.all(files.filter((name) => !added.includes(name)).map(async (name) => ({ name, bytes: await fs.readFile(path.join(env.plugin, name)) })));
    const receipt = await readJson(env.receipt);
    receipt.plugin_sha256 = hashPluginFiles(previous);
    await fs.writeFile(env.receipt, JSON.stringify(receipt));
    const before = await snapshot(env);

    const update = command(env, 'plugin-update', ['--apply']);
    assert.equal(update.body.reason, 'plugin_updated', update.stdout);
    assert.deepEqual(await pluginBytes(env), await Promise.all(files.map(async (name) => ({ name, bytes: await fs.readFile(path.join('integrations/openclaw', name)) }))));
    assert.deepEqual(await snapshot(env), before);

    const rollback = command(env, 'plugin-rollback', ['--apply']);
    assert.equal(rollback.body.reason, 'plugin_rolled_back', rollback.stdout);
    for (const name of added) await assert.rejects(fs.lstat(path.join(env.plugin, name)), { code: 'ENOENT' });
    for (const file of previous) assert.deepEqual(await fs.readFile(path.join(env.plugin, file.name)), file.bytes);
    assert.deepEqual(await snapshot(env), before);
  });
});

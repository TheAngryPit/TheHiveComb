import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runUpdate, updatePlan, verifySignature } from '../src/update.js';

test('preview fixes the origin and detects unsupported systems or malformed releases', () => {
  assert.equal(updatePlan('0.1.0-beta.8', 'linux', 'x64').url, 'https://github.com/TheAngryPit/TheHiveComb/releases/download/v0.1.0-beta.8/thehivecomb-0.1.0-beta.8-linux-x64.tar.gz');
  assert.equal(updatePlan('0.1.0-beta.9.2', 'linux', 'x64').asset, 'thehivecomb-0.1.0-beta.9.2-linux-x64.tar.gz');
  assert.match(updatePlan('0.1.0-beta.8', 'darwin', 'arm64').asset, /darwin-arm64\.dmg$/);
  assert.match(updatePlan('0.1.0-beta.7', 'darwin', 'arm64', 'tar.gz').asset, /darwin-arm64\.tar\.gz$/);
  assert.throws(() => updatePlan('0.1.0', 'linux', 'x64', 'dmg'), /unsupported_platform/);
  for (const v of ['../latest', '0.1.0-beta.8?redirect=x', '01.1.0', '0.1.0-beta.01', '0.1.0-beta.9.02', '0.1.0-beta.9.2.3', '0.1.0/../../secrets']) assert.throws(() => updatePlan(v, 'linux', 'x64'));
  assert.throws(() => updatePlan('0.1.0', 'linux', 'arm64'), /unsupported_platform/);
});

test('signature verification authenticates the bytes using the requested signer and namespace', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-update-test-'));
  try {
    const key = path.join(tmp, 'key');
    const artifact = path.join(tmp, 'artifact');
    const signers = path.join(tmp, 'signers');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
    await fs.writeFile(artifact, 'release bytes');
    await fs.writeFile(signers, `thehivecomb ${await fs.readFile(key + '.pub', 'utf8')}`);
    execFileSync('ssh-keygen', ['-Y', 'sign', '-f', key, '-n', 'thehivecomb-release', artifact], { stdio: 'ignore' });
    await verifySignature(artifact, artifact + '.sig', signers);
    await fs.writeFile(artifact, 'changed release bytes');
    await assert.rejects(verifySignature(artifact, artifact + '.sig', signers), /signature_verification_failed/);
    await fs.writeFile(artifact, 'release bytes');
    await fs.writeFile(signers, `different-identity ${await fs.readFile(key + '.pub', 'utf8')}`);
    await assert.rejects(verifySignature(artifact, artifact + '.sig', signers), /signature_verification_failed/);
  } finally { await fs.rm(tmp, { recursive: true, force: true }); }
});

test('invalid arguments fail before filesystem or network work', async () => {
  await assert.rejects(runUpdate(['--version', '../invalid', '--download', '/no/such/path']), /invalid_release_version/);
  await assert.rejects(runUpdate(['--version', '1.0.0', '--version', '2.0.0']), /duplicate_version/);
  await assert.rejects(runUpdate(['--download', '/no/such/path']), /invalid_release_version/);
});

test('download rejects a directory writable by other users without changing it', async () => {
  if (!((process.platform === 'darwin' && process.arch === 'arm64') || (process.platform === 'linux' && process.arch === 'x64'))) return;
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-update-parent-'));
  try {
    await fs.writeFile(path.join(tmp, 'keep'), 'intact');
    await fs.chmod(tmp, 0o777);
    await assert.rejects(runUpdate(['--version', '0.1.0-beta.8', '--download', tmp]), /download_directory_must_be_private_and_owned/);
    assert.deepEqual(await fs.readdir(tmp), ['keep']);
    assert.equal(await fs.readFile(path.join(tmp, 'keep'), 'utf8'), 'intact');
  } finally { await fs.chmod(tmp, 0o700); await fs.rm(tmp, { recursive: true, force: true }); }
});

test('CLI preview states that it cannot install or restart', () => {
  if (!((process.platform === 'darwin' && process.arch === 'arm64') || (process.platform === 'linux' && process.arch === 'x64'))) return;
  const cli = new URL('../src/cli.js', import.meta.url);
  const result = JSON.parse(execFileSync(process.execPath, [cli.pathname, 'update', '--version', '0.1.0-beta.8'], { encoding: 'utf8' }));
  assert.equal(result.status, 'preview');
  assert.equal(result.automatic_install, false);
  assert.match(result.next, /existing channel/);
});

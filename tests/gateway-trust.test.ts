import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertTrustedGatewayDir, enrollHarness, findHarness, revokeHarness } from '../src/gateway/registry.js';

test('authorization observes changed path trust and revocation on a deep gateway path', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'gateway-trust-'));
  const dir = path.join(base, ...Array.from({ length: 10 }, (_, i) => `level-${i}`), 'gateway');
  try {
    const { entry, token } = await enrollHarness(dir, { mode: 'owner_vault', host: 'codex', vaultRoot: base });
    assert.equal((await findHarness(dir, token))?.id, entry.id);
    await fs.chmod(base, 0o777);
    await assert.rejects(findHarness(dir, token), { message: 'gateway_dir_untrusted' });
    await fs.chmod(base, 0o700);
    assert.equal((await findHarness(dir, token))?.id, entry.id);
    await fs.chmod(dir, 0o755);
    await assert.rejects(findHarness(dir, token), { message: 'gateway_dir_untrusted' });
    await fs.chmod(dir, 0o700);
    assert.equal(await revokeHarness(dir, entry.id), true);
    assert.equal(await findHarness(dir, token), null);
  } finally {
    await fs.chmod(base, 0o700);
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('a user-owned symlink in the written path is rejected', { skip: process.getuid?.() === 0 }, async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'gateway-link-'));
  try {
    const target = path.join(base, 'target');
    const link = path.join(base, 'link');
    await fs.mkdir(path.join(target, 'gateway'), { recursive: true, mode: 0o700 });
    await fs.symlink(target, link);
    await assertTrustedGatewayDir(path.join(target, 'gateway'));
    await assert.rejects(assertTrustedGatewayDir(path.join(link, 'gateway')), { message: 'gateway_dir_untrusted' });
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

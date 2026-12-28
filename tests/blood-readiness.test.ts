import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bloodReadiness } from '../src/gateway/blood.js';
import { enrollHarness, prepareGatewayDir } from '../src/gateway/registry.js';

test('automatic Blood selection preserves first boot, outside vaults and incompatible Jev settings', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'blood-ready-')));
  try {
    const gateway = path.join(root, 'gateway');
    const vault = path.join(root, 'vault');
    const binary = path.join(root, 'comb-gateway');
    await fs.writeFile(binary, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    await prepareGatewayDir(gateway);
    assert.equal(await bloodReadiness(gateway, binary), 'blood_enrollment_required');
    await fs.mkdir(vault);
    await enrollHarness(gateway, { mode: 'owner_vault', host: 'openclaw', vaultRoot: vault });
    assert.equal(await bloodReadiness(gateway, binary), null);
    const config = path.join(gateway, 'preload.json');
    await fs.writeFile(config, JSON.stringify({ provider: 'typesafe', model: 'jev-latest', key_file: path.join(gateway, 'jev-key') }), { mode: 0o600 });
    assert.equal(await bloodReadiness(gateway, binary), null);
    await fs.writeFile(config, JSON.stringify({ provider: 'typesafe', model: 'jev-latest', key_file: path.join(root, 'external-key') }));
    assert.equal(await bloodReadiness(gateway, binary), 'blood_provider_incompatible');
    await fs.writeFile(config, JSON.stringify({ provider: 'typesafe', model: 'jev-latest', key_file: path.join(gateway, 'jev-key'), base_url: 'https://other.example' }));
    assert.equal(await bloodReadiness(gateway, binary), 'blood_provider_incompatible');
    await fs.rm(config);
    const other = await fs.mkdtemp(path.join(os.tmpdir(), 'blood-outside-'));
    try {
      await enrollHarness(gateway, { mode: 'owner_vault', host: 'codex', vaultRoot: await fs.realpath(other) });
      assert.equal(await bloodReadiness(gateway, binary), 'blood_vault_outside_profile');
    } finally { await fs.rm(other, { recursive: true, force: true }); }
    await fs.chmod(binary, 0o722);
    assert.equal(await bloodReadiness(gateway, binary), 'blood_runtime_unavailable');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

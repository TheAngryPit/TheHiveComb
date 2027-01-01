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

test('existing owner layout, private provider and mixed registrations', async () => {
  const root = await fs.mkdtemp(path.join(os.userInfo().homedir, '.comb-layout-'));
  try {
    const profile = path.join(root,'.theangryskills');
    const gateway = path.join(profile,'gateway');
    const vault = path.join(root,'.agents','skills');
    const binary = path.join(root,'binary');
    await fs.mkdir(profile,{mode:0o700});
    await fs.mkdir(vault,{recursive:true,mode:0o755});
    await fs.writeFile(binary,'fixture',{mode:0o700});
    await prepareGatewayDir(gateway);
    await enrollHarness(gateway,{host:'openclaw',mode:'owner_vault',vaultRoot:vault});
    const key = path.join(profile,'provider.key');
    await fs.writeFile(key,'fixture',{mode:0o600});
    await fs.writeFile(path.join(gateway,'preload.json'),JSON.stringify({provider:'typesafe',key_file:key}),{mode:0o600});
    const ready = () => bloodReadiness(gateway,binary);
    assert.equal(await ready(),null);
    await fs.chmod(vault,0o775);
    assert.equal(await ready(),'blood_vault_outside_profile');
    await fs.chmod(vault,0o755);
    await fs.chmod(key,0o644);
    assert.equal(await ready(),'blood_provider_incompatible');
    await fs.chmod(key,0o600);
    await fs.rename(key,key+'.real');
    await fs.symlink(key+'.real',key);
    assert.equal(await ready(),'blood_provider_incompatible');
    await fs.unlink(key);
    await fs.rename(key+'.real',key);
    const sha = 'a'.repeat(64);
    await fs.writeFile(path.join(gateway,'harnesses',sha+'.json'),JSON.stringify({
      schema_version:'theangryskills.gateway-harness.v1',id:'team',host:'codex',token_sha256:sha,
      created_at:1,mode:'governed',config_path:'policy',state_dir:'state',session_id:'team'
    }),{mode:0o600});
    assert.equal(await ready(),'blood_governed_profile');
  } finally { await fs.rm(root,{recursive:true,force:true}); }
});

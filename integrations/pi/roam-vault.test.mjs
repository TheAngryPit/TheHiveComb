import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./roam-vault.mjs',import.meta.url));
const cli = fileURLToPath(new URL('../../bin/thehivecomb',import.meta.url));
function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(),'comb-roam-vault-'));
  const gateway = join(root,'gateway'), vault = join(root,'vault');
  mkdirSync(gateway,{mode:0o700}); mkdirSync(vault,{mode:0o700});
  const env = {...process.env,HOME:root,COMB_BIN:cli,COMB_GATEWAY_DIR:gateway,COMB_VAULT:vault,COMB_PORT:'17891'};
  const folder = join(root,'.config','pi'), grants = join(folder,'thehivecomb-vaults');
  const run = (action,session,extra = {}) => spawnSync(process.execPath,[script,action,session],{env:{...env,...extra},encoding:'utf8'});
  try { fn({root,gateway,vault,folder,grants,run}); } finally { rmSync(root,{recursive:true,force:true}); }
}
test('real CLI keeps registrations independent and verifies identity before revocation', () => fixture(f => {
  assert.equal(f.run('grant','alpha').status,0);
  assert.equal(f.run('grant','beta').status,0);
  const a = JSON.parse(readFileSync(join(f.grants,'alpha.json'),'utf8'));
  const b = JSON.parse(readFileSync(join(f.grants,'beta.json'),'utf8'));
  assert.notEqual(a.id,b.id); assert.notEqual(a.token,b.token);
  assert.equal(a.session,'alpha'); assert.equal(a.url,'http://127.0.0.1:17891/mcp');
  assert.equal(f.run('grant','alpha').status !== 0,true);
  const changed = {...a,id:b.id};
  writeFileSync(join(f.grants,'alpha.json'),JSON.stringify(changed),{mode:0o600});
  assert.notEqual(f.run('revoke','alpha').status,0);
  assert.equal(readdirSync(join(f.gateway,'harnesses')).length,2);
  writeFileSync(join(f.grants,'alpha.json'),JSON.stringify(a),{mode:0o600});
  assert.equal(f.run('revoke','alpha').status,0);
  assert.equal(readdirSync(join(f.gateway,'harnesses')).length,1);
  assert.deepEqual(JSON.parse(readFileSync(join(f.grants,'beta.json'),'utf8')),b);
  assert.equal(f.run('revoke','beta').status,0);
}));
test('grant rejects shared or untrusted configuration before creating a registration', () => fixture(f => {
  mkdirSync(f.folder,{recursive:true,mode:0o700});
  writeFileSync(join(f.folder,'mcp.json'),JSON.stringify({mcpServers:{thehivecomb:{command:'x'}}}));
  assert.notEqual(f.run('grant','alpha').status,0);
  rmSync(join(f.folder,'mcp.json'));
  writeFileSync(join(f.folder,'mcp.json'),JSON.stringify({mcpServers:{alias:{command:'node',args:['/tmp/roam-stdio.mjs']}}}));
  assert.notEqual(f.run('grant','alpha').status,0);
  rmSync(join(f.folder,'mcp.json'));
  symlinkSync(join(f.root,'missing'),join(f.folder,'thehivecomb-connection.json'));
  assert.notEqual(f.run('grant','alpha').status,0);
  rmSync(join(f.folder,'thehivecomb-connection.json'));
  writeFileSync(join(f.folder,'thehivecomb-connection.json'),'{}');
  assert.notEqual(f.run('grant','alpha').status,0);
  rmSync(join(f.folder,'thehivecomb-connection.json'));
  symlinkSync(f.root,f.grants);
  assert.notEqual(f.run('grant','alpha').status,0);
  assert.notEqual(f.run('grant','../escape').status,0);
}));
test('unsafe grant and gateway failures keep the enrollment and file', () => fixture(f => {
  assert.equal(f.run('grant','alpha').status,0);
  chmodSync(join(f.grants,'alpha.json'),0o644);
  assert.notEqual(f.run('revoke','alpha').status,0);
  chmodSync(join(f.grants,'alpha.json'),0o600);
  assert.notEqual(f.run('revoke','alpha',{COMB_BIN:'/nonexistent'}).status,0);
  assert.equal(readdirSync(join(f.gateway,'harnesses')).length,1);
  assert.equal(f.run('revoke','alpha').status,0);
}));

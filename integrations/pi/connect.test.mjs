import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), 'comb-pi-install-'));
  try {
    const source = join(root, 'source'); mkdirSync(source);
    for (const file of ['connect.mjs', 'preload.mjs']) writeFileSync(join(source,file), readFileSync(new URL(file,import.meta.url)));
    writeFileSync(join(source,'roam-stdio.mjs'), 'export {}\n');
    const gateway = join(root,'gateway'), vault = join(root,'vault'), bin = join(root,'comb'), calls = join(root,'calls');
    mkdirSync(vault); mkdirSync(gateway);
    writeFileSync(bin, `#!/bin/sh\necho "$*" >> '${calls}'\ncase "$3" in\nenroll) echo '{"status":"ok","harness_id":"pi-roam-test","token":"test-secret"}';;\nrevoke) echo '{"status":"ok"}';;\nesac\n`, {mode:0o700});
    const env = {...process.env,HOME:root,COMB_BIN:bin,COMB_GATEWAY_DIR:gateway,COMB_VAULT:vault,COMB_PORT:'17891'};
    const folder=join(root,'.config','pi'), config=join(folder,'mcp.json'), receipt=join(folder,'thehivecomb-receipt.json'), bridge=join(folder,'roam-stdio.mjs'), connection=join(folder,'thehivecomb-connection.json');
    const run = action => spawnSync(process.execPath,[join(source,'connect.mjs'),'pi-roam',action],{env,encoding:'utf8'});
    fn({root,source,gateway,vault,calls,folder,config,receipt,bridge,connection,run});
  } finally { rmSync(root,{recursive:true,force:true}); }
}
const contents = path => JSON.parse(readFileSync(path,'utf8'));
test('Roam installs stdio and removes the enrollment only if managed files are intact', () => fixture(f => {
  assert.equal(f.run('install').status,0);
  const entry = contents(f.config).mcpServers.thehivecomb;
  assert.equal(entry.command,process.execPath); assert.deepEqual(entry.args,[f.bridge]);
  assert.equal('headers' in entry,false); assert(!readFileSync(f.config,'utf8').includes('test-secret'));
  assert.deepEqual(contents(f.connection),{url:'http://127.0.0.1:17891/mcp',token:'test-secret'});
  assert.equal(statSync(f.connection).mode & 0o777,0o600);
  assert.equal(f.run('upgrade').status,0);
  const changedEntry=contents(f.config); changedEntry.mcpServers.thehivecomb.command='/old/node';
  const registered=contents(f.receipt); registered.hash=digest(changedEntry);
  writeFileSync(f.config,JSON.stringify(changedEntry)); writeFileSync(f.receipt,JSON.stringify(registered));
  assert.equal(f.run('upgrade').status,0); assert.equal(contents(f.config).mcpServers.thehivecomb.command,process.execPath);
  writeFileSync(join(f.source,'roam-stdio.mjs'),'new bridge'); assert.notEqual(f.run('upgrade').status,0);
  writeFileSync(join(f.source,'roam-stdio.mjs'),'export {}\n');
  const script=readFileSync(f.bridge); writeFileSync(f.bridge,'tampered');
  assert.notEqual(f.run('remove').status,0); assert.notEqual(f.run('upgrade').status,0);
  writeFileSync(f.bridge,script);
  const original=readFileSync(f.connection); writeFileSync(f.connection,'changed');
  assert.notEqual(f.run('remove').status,0);
  assert.equal(readFileSync(f.calls,'utf8').trim().split('\n').length,1);
  writeFileSync(f.connection,original);
  assert.equal(f.run('remove').status,0);
  assert.match(readFileSync(f.calls,'utf8'), /revoke/);
}));
test('owned legacy Roam registration migrates without reenrolling and rejects changes', () => fixture(f => {
  mkdirSync(f.folder,{recursive:true});
  const legacy={mcpServers:{thehivecomb:{url:'http://127.0.0.1:17891/mcp',headers:{Authorization:'Bearer previous-secret'}}}};
  writeFileSync(f.config,JSON.stringify(legacy));
  writeFileSync(f.receipt,JSON.stringify({host:'pi-roam',gateway:f.gateway,url:'http://127.0.0.1:17891/mcp',id:'pi-roam-existing',hash:digest(legacy)}));
  const changed=structuredClone(legacy); changed.mcpServers.thehivecomb.url='http://127.0.0.1:17892/mcp'; writeFileSync(f.config,JSON.stringify(changed));
  assert.notEqual(f.run('upgrade').status,0); assert.deepEqual(contents(f.config),changed);
  writeFileSync(f.config,JSON.stringify(legacy));
  writeFileSync(f.bridge,'foreign'); assert.notEqual(f.run('upgrade').status,0);
  assert.deepEqual(contents(f.config),legacy); rmSync(f.bridge);
  assert.equal(f.run('upgrade').status,0);
  assert.equal(contents(f.connection).token,'previous-secret');
  assert.equal(contents(f.receipt).id,'pi-roam-existing');
  assert.equal(f.run('upgrade').status,0);
  assert.equal(f.run('remove').status,0);
  const calls=readFileSync(f.calls,'utf8').trim().split('\n');
  assert.equal(calls.length,1); assert.match(calls[0],/revoke/);
}));

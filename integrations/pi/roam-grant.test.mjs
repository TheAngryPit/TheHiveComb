import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

test('Roam enrollment is explicit, pins the connection and never overwrites a grant', t => {
  const HOME = mkdtempSync(join(tmpdir(),'roam-test-'));
  t.after(() => rmSync(HOME,{recursive:true,force:true}));
  const dir = join(HOME,'.config','pi');
  mkdirSync(dir,{recursive:true});
  const run = (...args) => spawnSync(process.execPath,[fileURLToPath(new URL('./roam-grant.mjs',import.meta.url)),...args],{env:{HOME}});
  assert.notEqual(run('alpha').status,0);
  writeFileSync(join(dir,'thehivecomb-connection.json'),JSON.stringify({token:'test-key',url:'http://127.0.0.1:7777/mcp'}),{mode:0o600});
  assert.notEqual(run('*').status,0);
  assert.equal(run('alpha','beta').status,0);
  assert.notEqual(run('gamma').status,0);
  const grant = join(dir,'thehivecomb-preload.json');
  assert.equal(statSync(grant).mode & 0o777,0o600);
  const value = JSON.parse(readFileSync(grant));
  assert.deepEqual(value.sessions,['alpha','beta']);
  assert.match(value.connectionHash,/^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(value).includes('test-key'),false);
});

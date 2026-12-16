import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { OwnerVault } from '../../dist/src/vault/skills.js';

test('refresh across batches keeps the real folder, stable order and changed content', async t => {
  const root = await mkdtemp(join(tmpdir(),'comb-order-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const skill = async (name, body) => {
    await mkdir(join(root,name),{recursive:true});
    await writeFile(join(root,name,'SKILL.md'),'---\nname: '+name+'\ndescription: '+body+'\n---\n'+body);
  };
  await skill('z-real','original');
  await symlink(join(root,'z-real'),join(root,'a-alias'));
  for (let i=0;i<17;i++) await skill('mid-'+i,'middle');
  const vault = new OwnerVault(root);
  await vault.refresh();
  const first = vault.all().map(s=>s.folder);
  assert.equal(first.length,18);
  assert.ok(first.includes('z-real'));
  assert.ok(!first.includes('a-alias'));
  await skill('z-real','updated');
  await vault.refresh(true);
  assert.deepEqual(vault.all().map(s=>s.folder),first);
  assert.equal(vault.byName('z-real').skill.description,'updated');
});

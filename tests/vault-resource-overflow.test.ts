import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { maxResources, OwnerVault } from '../src/vault/skills.js';

test('resource traversal stops only after a verified nested overflow', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vault-overflow-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'skill');
  await fs.mkdir(path.join(dir, 'a'), { recursive: true });
  await fs.mkdir(path.join(dir, 'z'));
  await fs.writeFile(path.join(dir, 'SKILL.md'), '---\nname: skill\n---\n');
  for (let i = 0; i < maxResources + 1; i++) {
    await fs.writeFile(path.join(dir, 'a', `${String(i).padStart(3, '0')}.txt`), 'x');
  }
  await fs.writeFile(path.join(dir, 'z', 'later.txt'), 'x');
  const original = fs.lstat;
  const calls: string[] = [];
  t.mock.method(fs, 'lstat', async (...args: Parameters<typeof original>) => {
    calls.push(String(args[0]));
    return original(...args);
  });
  const vault = new OwnerVault(root);
  await vault.refresh(true);
  const skill = vault.all()[0]!;
  assert.equal(skill.resourcesComplete, false);
  assert.deepEqual(skill.resources.map(r => r.path), Array.from({ length: maxResources }, (_, i) => `a/${String(i).padStart(3, '0')}.txt`));
  assert.equal(calls.filter(file => file.startsWith(path.join(dir, 'a') + path.sep)).length, 201);
  assert.ok(!calls.includes(path.join(dir, 'z', 'later.txt')));
});

test('exact cap and invalid entries do not stop traversal or imply overflow', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vault-cap-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'skill');
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'SKILL.md'), '---\nname: skill\n---\n');
  for (let i = 0; i < maxResources; i++) await fs.writeFile(path.join(dir, `a${String(i).padStart(3, '0')}`), 'x');
  await fs.symlink('a000', path.join(dir, 'z-link'));
  await fs.mkdir(path.join(dir, 'z-dir'));
  await fs.writeFile(path.join(dir, 'z-dir', '.hidden'), 'x');
  const vault = new OwnerVault(root);
  await vault.refresh(true);
  assert.equal(vault.all()[0]!.resources.length, maxResources);
  assert.equal(vault.all()[0]!.resourcesComplete, true);
  await fs.writeFile(path.join(dir, 'z-dir', 'invalid'), 'x');
  await fs.writeFile(path.join(dir, 'z-dir', 'valid'), 'x');
  const original = fs.lstat;
  t.mock.method(fs, 'lstat', async (...args: Parameters<typeof original>) => {
    if (String(args[0]) === path.join(dir, 'a000') || String(args[0]) === path.join(dir, 'z-dir', 'invalid')) throw new Error('synthetic failure');
    return original(...args);
  });
  await vault.refresh(true);
  assert.equal(vault.all()[0]!.resourcesComplete, false);
  assert.equal(vault.all()[0]!.resources.length, maxResources);
  assert.equal(vault.all()[0]!.resources.at(-1)!.path, 'z-dir/valid');
});

test('an invalid entry after the cap does not hide a later verified overflow', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vault-invalid-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'skill');
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'SKILL.md'), '---\nname: skill\n---\n');
  for (let i = 0; i < maxResources; i++) await fs.writeFile(path.join(dir, `a${String(i).padStart(3, '0')}`), 'x');
  await fs.writeFile(path.join(dir, 'z-invalid'), 'x');
  await fs.writeFile(path.join(dir, 'z-valid'), 'x');
  const original = fs.lstat;
  const calls: string[] = [];
  t.mock.method(fs, 'lstat', async (...args: Parameters<typeof original>) => {
    calls.push(String(args[0]));
    if (String(args[0]) === path.join(dir, 'z-invalid')) throw new Error('synthetic failure');
    return original(...args);
  });
  const vault = new OwnerVault(root);
  await vault.refresh(true);
  assert.equal(vault.all()[0]!.resources.length, maxResources);
  assert.equal(vault.all()[0]!.resourcesComplete, false);
  assert.ok(calls.includes(path.join(dir, 'z-valid')));
});

test('depth limits mark the listing incomplete without hiding later resources', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vault-depth-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'skill');
  await fs.mkdir(path.join(dir, 'a', 'b', 'c', 'd', 'e'), { recursive: true });
  await fs.writeFile(path.join(dir, 'SKILL.md'), '---\nname: skill\n---\n');
  await fs.writeFile(path.join(dir, 'a', 'b', 'c', 'd', 'e', 'too-deep'), 'x');
  await fs.writeFile(path.join(dir, 'z-visible'), 'x');
  const vault = new OwnerVault(root);
  await vault.refresh(true);
  assert.equal(vault.all()[0]!.resourcesComplete, false);
  assert.deepEqual(vault.all()[0]!.resources.map(r => r.path), ['z-visible']);
});

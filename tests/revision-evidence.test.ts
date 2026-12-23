import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { maxResources, OwnerVault } from '../src/vault/skills.js';

const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

async function inVault(run: (vault: OwnerVault, skillDir: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'revision-evidence-'));
  const skillDir = path.join(root, 'sample-skill');
  await fs.mkdir(skillDir);
  await fs.writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: sample-skill\n---\nSkill body.\n');
  const vault = new OwnerVault(root);
  try {
    await vault.refresh(true);
    await run(vault, skillDir);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

test('complete revision evidence hashes every readable bundle file and matches the preload revision', async () => {
  await inVault(async (vault, skillDir) => {
    await fs.writeFile(path.join(skillDir, 'guide.txt'), 'Resource body.\n');
    await vault.refresh(true);
    const skill = vault.all()[0]!;
    const evidence = await vault.revisionEvidence(skill);
    const expectedLines = [
      `SKILL.md\0${digest(skill.body)}\n`,
      `guide.txt\0${digest('Resource body.\n')}\n`,
    ].sort().join('');
    assert.deepEqual(evidence, {
      revision: `sha256:${digest(expectedLines)}`,
      revisionStatus: 'complete',
    });
    assert.equal(evidence.revision, await vault.bundleRevision(skill));
  });
});

test('an oversized listed resource keeps the compatible revision but marks evidence partial', async () => {
  await inVault(async (vault, skillDir) => {
    const resource = path.join(skillDir, 'large.bin');
    await fs.writeFile(resource, 'small');
    await vault.refresh(true);
    const skill = vault.all()[0]!;
    await fs.writeFile(resource, Buffer.alloc(1024 * 1024 + 1, 7));

    const evidence = await vault.revisionEvidence(skill);
    assert.deepEqual(evidence, {
      revision: await vault.bundleRevision(skill),
      revisionStatus: 'partial',
    });
    assert.match(evidence.revision ?? '', /^sha256:[0-9a-f]{64}$/);
  });
});

test('a resource added after the vault scan cannot be omitted from complete evidence', async () => {
  await inVault(async (vault, skillDir) => {
    const skill = vault.all()[0]!;
    await fs.writeFile(path.join(skillDir, 'late.txt'), 'Added after scan.\n');

    assert.equal((await vault.revisionEvidence(skill)).revisionStatus, 'partial');
  });
});

test('resource limits never produce complete evidence for an unlisted remainder', async () => {
  await inVault(async (vault, skillDir) => {
    for (let i = 0; i <= maxResources; i += 1) {
      await fs.writeFile(path.join(skillDir, `resource-${String(i).padStart(3, '0')}.txt`), 'x');
    }
    await vault.refresh(true);
    const skill = vault.all()[0]!;
    assert.equal(skill.resources.length, maxResources);
    assert.equal((await vault.revisionEvidence(skill)).revisionStatus, 'partial');
  });
});

test('a large unrelated asset does not mask an equal-size guide edit', async () => {
  await inVault(async (vault, dir) => {
    await fs.writeFile(path.join(dir, 'asset.bin'), Buffer.alloc(1024 * 1024 + 1));
    await fs.writeFile(path.join(dir, 'guide.txt'), 'one');
    await vault.refresh(true);
    const skill = vault.all()[0]!;
    const first = await vault.revisionEvidence(skill);
    await fs.writeFile(path.join(dir, 'guide.txt'), 'two');
    const next = await vault.revisionEvidence(skill);
    assert.equal(next.revisionStatus, 'partial');
    assert.notEqual(first.revision, next.revision);
  });
});

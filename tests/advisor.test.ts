import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { advisor, rankSkills } from '../src/vault/advisor.js';

async function fixture(run: (native: string, vault: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-advisor-'));
  const native = path.join(root, 'native');
  const vault = path.join(root, 'vault');
  await fs.mkdir(native);
  await fs.mkdir(vault);
  try { await run(native, vault); } finally { await fs.rm(root, { recursive: true, force: true }); }
}
async function add(root: string, name: string, description: string) {
  const dir = path.join(root, name);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n`);
}

test('ranking distinguishes rare words and Unicode matches', () => {
  const ranked = rankSkills('auditar acessibilidade swiftui', [
    { name: 'general', description: 'review an application' },
    { name: 'swiftui-a11y', description: 'auditar acessibilidade SwiftUI' },
  ]);
  assert.equal(ranked[0].name, 'swiftui-a11y');
});

test('advisor searches both explicit roots and merges identical names with provenance', async () => {
  await fixture(async (native, vault) => {
    await add(native, 'accessibility-audit', 'Audit application accessibility');
    await add(vault, 'accessibility-audit', 'Audit application accessibility');
    await add(vault, 'swiftui-review', 'Review SwiftUI layouts');
    const result = await advisor('advise', ['accessibility audit swiftui', '--native-root', native, '--vault-root', vault]);
    assert.deepEqual(result.candidates[0].sources, ['native', 'vault']);
    assert.ok(result.candidates.some((candidate) => candidate.name === 'swiftui-review'));
  });
});

test('explicit absent shortcut stays empty despite loose description matches', async () => {
  await fixture(async (native, vault) => {
    await add(native, 'audit-accessibility', 'Audit application accessibility');
    const result = await advisor('advise', ['$missing-skill', '--native-root', native]);
    assert.deepEqual(result.candidates, []);
  });
});

test('audit reports collisions and broken symlinks', async () => {
  await fixture(async (native, vault) => {
    await add(native, 'shared-skill', 'Shared procedure');
    await add(vault, 'shared-skill', 'Shared procedure');
    await fs.symlink(path.join(vault, 'missing'), path.join(vault, 'broken'));
    const result = await advisor('audit', ['--native-root', native, '--vault-root', vault]);
    assert.equal(result.collisions.length, 1);
    assert.deepEqual(result.collisions[0].sources, ['native', 'vault']);
    assert.equal(result.brokenLinks.length, 1);
  });
});

test('advice honors invocation permissions and keeps different instructions separate', async () => {
  await fixture(async (native, vault) => {
    await add(native, 'private', 'Review code\ndisable-model-invocation: true');
    await add(vault, 'automatic', 'Review code\nuser-invocable: false');
    for (const dir of [native, vault]) {
      await add(dir, 'shared', 'Review code');
      await fs.appendFile(path.join(dir, 'shared', 'SKILL.md'), path.basename(dir));
    }
    const lookup = (q: string) => advisor('advise', [q, '--native-root', native, '--vault-root', vault]);
    assert.deepEqual((await lookup('$automatic')).candidates, []);
    assert.equal((await lookup('/private')).candidates.length, 1);
    assert.ok(!(await lookup('Review code')).candidates.some(c => c.name === 'private'));
    assert.equal((await lookup('$shared')).candidates.length, 2);
  });
});

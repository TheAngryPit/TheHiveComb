import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { scanOnboard } from '../src/inventory/onboard-scan.js';
import type { Source } from '../src/inventory/onboard-roots.js';

async function fixture(fn: (dir: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-onboard-scan-'));
  try { await fn(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
async function skill(dir: string) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'SKILL.md'), 'not read by inventory');
}
function src(harness: string, dir: string): Source {
  return { harness, scope: 'user', path: dir };
}

test('deduplicates physical skills across roots and aliases while preserving distinct bindings', async () => {
  await fixture(async (dir) => {
    const one = path.join(dir, 'one');
    const two = path.join(dir, 'two');
    await skill(path.join(one, 'group', 'shared'));
    await skill(path.join(two, 'shared'));
    await fs.symlink(path.join(one, 'group', 'shared'), path.join(two, 'alias'));
    const snapshot = await scanOnboard([src('codex', one), src('claude', two), src('second-codex', one)]);
    assert.equal(snapshot.skills.length, 2);
    const primary = snapshot.skills.find((row) => row.bindings.some((binding) => binding.harness === 'codex'))!;
    assert.deepEqual(primary.bindings.map((row) => row.harness).sort(), ['claude', 'codex', 'second-codex']);
    assert.equal(snapshot.skills.filter((row) => row.name === 'shared').length, 2);
    assert.deepEqual(snapshot.roots.map((root) => root.status), ['ok', 'ok', 'ok']);
    assert.deepEqual(snapshot.warnings, []);
  });
});

test('reports missing and unresolved paths and does not traverse symlinks or nested skill bundles', async () => {
  await fixture(async (dir) => {
    const root = path.join(dir, 'root');
    const external = path.join(dir, 'external');
    await skill(path.join(root, 'first'));
    await skill(path.join(root, 'first', 'references', 'not-another'));
    await skill(path.join(root, 'node_modules', 'ignore'));
    await skill(path.join(root, 'build'));
    await skill(path.join(root, 'dist'));
    await skill(path.join(root, 'target'));
    await fs.mkdir(path.join(root, 'linked-marker'));
    await fs.symlink(path.join(external, 'secret', 'SKILL.md'), path.join(root, 'linked-marker', 'SKILL.md'));
    await skill(path.join(root, '.hidden', 'ignore'));
    await skill(path.join(external, 'secret'));
    await fs.symlink(external, path.join(root, 'foreign'));
    await fs.symlink(path.join(dir, 'no-such-target'), path.join(root, 'broken'));
    const snapshot = await scanOnboard([src('openclaw', root), src('pi', path.join(dir, 'missing'))]);
    assert.deepEqual(snapshot.skills.map((row) => row.name), ['build', 'dist', 'first', 'target']);
    assert.deepEqual(snapshot.roots.map((row) => row.status), ['partial', 'missing']);
    assert.equal(snapshot.warnings.length, 3);
    assert(snapshot.warnings.some((warning) => warning.includes('foreign')));
    assert(snapshot.warnings.some((warning) => warning.includes('broken')));
  });
});

test('reports non-directory configured roots rather than claiming an empty scan', async () => {
  await fixture(async (dir) => {
    const file = path.join(dir, 'file');
    await fs.writeFile(file, 'data');
    const snapshot = await scanOnboard([src('hermes', file)]);
    assert.equal(snapshot.roots[0]!.status, 'unreadable');
    assert.equal(snapshot.skills.length, 0);
    assert.equal(snapshot.warnings.length, 1);
  });
});

test('two links to one external skill retain both names without listing its siblings', async () => {
  await fixture(async dir => {
    const native = path.join(dir, 'native');
    const external = path.join(dir, 'external');
    await fs.mkdir(native);
    await skill(path.join(external, 'source'));
    await skill(path.join(external, 'private'));
    for (const name of ['alias-a', 'alias-b']) await fs.symlink(path.join(external, 'source'), path.join(native, name));
    const result = await scanOnboard([src('pi', native)]);
    assert.equal(result.skills.length, 1);
    assert.deepEqual(result.skills[0].bindings.map(b => path.basename(b.path)), ['alias-a', 'alias-b']);
    assert.ok(!JSON.stringify(result).includes(external));
    assert.deepEqual(result.warnings, []);
    await fs.unlink(path.join(native, 'alias-a'));
    const refreshed = await scanOnboard([src('pi', native)]);
    assert.equal(refreshed.skills[0].bindings.length, 1);
    assert.equal(refreshed.skills[0].name, 'alias-b');
  });
});

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { UsageStore, type Use } from '../src/gateway/usage.js';
import { sliceRows } from '../src/gateway/usage-scores.js';
import { RankSnapshots } from '../src/gateway/usage-snapshots.js';
import { listCap, listSkills } from '../src/vault/mcp-skills.js';
import { OwnerVault } from '../src/vault/skills.js';

const DAY = 86_400_000;
const harness = 'claude-0000000000000001';
const use = (folder: string, extra: Partial<Use> = {}): Use => ({ host: 'claude', harness, folder, hash: '0'.repeat(32), op: 'load', ...extra });

async function withStore(run: (store: UsageStore) => Promise<void>) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'usage-edges-')));
  const store = await UsageStore.openWritable(path.join(dir, 'gateway'));
  try {
    await run(store);
  } finally {
    store.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('a fresh skill the listing cannot serve never costs a valid skill its slot', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'usage-edges-vault-')));
  try {
    for (let n = 0; n < listCap; n += 1) {
      const folder = `skill-${String(n).padStart(3, '0')}`;
      await fs.mkdir(path.join(dir, folder));
      await fs.writeFile(path.join(dir, folder, 'SKILL.md'), `---\nname: ${folder}\ndescription: Skill number ${n}\n---\n# ${folder}\n`);
    }
    await fs.mkdir(path.join(dir, 'zz-fresh-unfit'));
    await fs.writeFile(path.join(dir, 'zz-fresh-unfit', 'SKILL.md'), '---\nname: a-different-name\ndescription: Freshly installed\n---\n# unfit\n');
    const vault = new OwnerVault(dir);
    await vault.refresh(true);
    const hot: string[] = [];
    const request = { vault, allow: () => true, hot };
    const plain = await listSkills(request);
    const withFresh = await listSkills({ ...request, fresh: ['a-different-name'] });
    const count = (reply: Awaited<ReturnType<typeof listSkills>>) => ('result' in reply && Array.isArray(reply.result.skills) ? reply.result.skills.length : -1);
    assert.equal(count(plain), listCap);
    assert.equal(count(withFresh), listCap);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a load counts only if no other skill is loaded within the next minute, even after a reload of the same skill', async () => {
  await withStore(async (store) => {
    const at = Date.now() - DAY;
    store.record(use('first-pick'), at);
    store.record(use('first-pick'), at + 10_000);
    store.record(use('second-pick'), at + 20_000);
    const scores = await store.skillScores({ nowMs: Date.now(), harness });
    assert.deepEqual([...scores.keys()], ['second-pick']);
  });
});

test('a skill the harness read natively counts as a pick, and replaces a different load just before it', async () => {
  await withStore(async (store) => {
    const at = Date.now() - DAY;
    store.record(use('read-natively', { op: 'native_read' }), at);
    store.record(use('loaded-then-dropped'), at + 60 * 60_000);
    store.record(use('read-after', { op: 'native_read' }), at + 60 * 60_000 + 5_000);
    const scores = await store.skillScores({ nowMs: Date.now(), harness });
    assert.deepEqual([...scores.keys()].sort(), ['read-after', 'read-natively']);
  });
});

test('once a new session starts a ranking, every request of that harness gets the new order', async () => {
  await withStore(async (store) => {
    const now = Date.now();
    for (let n = 0; n < sliceRows * 2; n += 1) store.record(use(n % 2 === 0 ? 'old-favourite' : `filler-${n % 7}`), now - 21 * DAY + n * 61_000);
    const snapshots = new RankSnapshots();
    assert.equal((await snapshots.get(harness, store)).order[0], 'old-favourite');
    for (let n = 0; n < sliceRows * 2; n += 1) store.record(use('new-favourite'), now - DAY + n * 1);
    const renewing = snapshots.get(harness, store, true);
    const during = snapshots.get(harness, store);
    const orders = [(await renewing).order[0], (await during).order[0], (await snapshots.get(harness, store)).order[0]];
    assert.deepEqual(orders, ['new-favourite', 'new-favourite', 'new-favourite']);
  });
});

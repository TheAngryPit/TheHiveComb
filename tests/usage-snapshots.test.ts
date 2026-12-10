import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { UsageStore, usagePath, type Use } from '../src/gateway/usage.js';
import { sliceRows } from '../src/gateway/usage-scores.js';
import { RankSnapshots, snapshotTtlMs } from '../src/gateway/usage-snapshots.js';
import { replacedWithinMs, scoreHalfLifeMs } from '../src/vault/usage-rank.js';

const DAY = 86_400_000;
const hash = (n: number) => n.toString(16).padStart(32, '0');
const h1 = 'claude-0000000000000001';
const h2 = 'claude-0000000000000002';
const h3 = 'claude-0000000000000003';
const use = (folder: string, harness = h1, extra: Partial<Use> = {}): Use => ({ host: 'claude', harness, folder, hash: hash(1), op: 'load', ...extra });

async function withStore(run: (store: UsageStore, gateway: string) => void | Promise<void>) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'usage-snap-')));
  const gateway = path.join(dir, 'gateway');
  const store = await UsageStore.openWritable(gateway);
  try {
    await run(store, gateway);
  } finally {
    store.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('a load is worth half as much for every 14 days, and a row past 90 days is worth nothing', async () => {
  await withStore(async (store) => {
    const now = Date.now();
    store.record(use('today'), now);
    store.record(use('fortnight'), now - 14 * DAY);
    store.record(use('month'), now - 28 * DAY);
    store.record(use('edge'), now - 89 * DAY);
    store.record(use('gone'), now - 91 * DAY);
    const scores = await store.skillScores({ nowMs: now });
    assert.ok(Math.abs(scores.get('today')! - 1) < 1e-9);
    assert.ok(Math.abs(scores.get('fortnight')! - 0.5) < 1e-9);
    assert.ok(Math.abs(scores.get('month')! - 0.25) < 1e-9);
    assert.ok(scores.get('edge')! > 0);
    assert.equal(scores.has('gone'), false);
  });
});

test('a describe never counts, and the replaced-load window is a minute per harness and agent', async () => {
  await withStore(async (store) => {
    const now = Date.now();
    store.record(use('looked-at', h1, { op: 'describe' }), now - DAY);
    store.record(use('wrong-pick'), now - 2 * DAY);
    store.record(use('right-pick'), now - 2 * DAY + 59_000);
    store.record(use('slow-a'), now - 3 * DAY);
    store.record(use('slow-b'), now - 3 * DAY + 61_000);
    store.record(use('other-harness-a', h2), now - 4 * DAY);
    store.record(use('other-harness-b', h1), now - 4 * DAY + 1000);
    const scores = await store.skillScores({ nowMs: now, harness: h1 });
    assert.equal(scores.has('looked-at'), false);
    assert.equal(scores.has('wrong-pick'), false);
    assert.ok(scores.has('right-pick'));
    assert.ok(scores.has('slow-a'), 'a replacement after a minute is a new task, not a correction');
    assert.ok(scores.has('other-harness-b'));
    assert.equal((await store.skillScores({ nowMs: now, harness: h2 })).has('other-harness-a'), true);
  });
});

test('a table bigger than one slice scores exactly as one pass would, and the event loop keeps running while it does', async () => {
  await withStore(async (store, gateway) => {
    const now = Date.now();
    const total = sliceRows * 3 + 777;
    const folders = Array.from({ length: total }, (_, i) => `skill-${Math.floor(i / 7) % 40}`);
    const times = Array.from({ length: total }, (_, i) => now - 80 * DAY + i * 90_000 + (i % 5) * 1000);
    const raw = new DatabaseSync(usagePath(gateway));
    try {
      const insert = raw.prepare('INSERT INTO skill_use (at, host, folder, hash, op, harness, agent) VALUES (?, ?, ?, ?, ?, ?, ?)');
      raw.exec('BEGIN');
      for (let i = 0; i < total; i += 1) insert.run(times[i]!, 'claude', folders[i]!, hash(1), i % 11 === 0 ? 'read_resource' : 'load', h1, null);
      raw.exec('COMMIT');
    } finally {
      raw.close();
    }
    const expected = new Map<string, number>();
    const loads = Array.from({ length: total }, (_, i) => i).filter((i) => i % 11 !== 0);
    for (let k = 0; k < loads.length; k += 1) {
      const i = loads[k]!;
      const next = loads[k + 1];
      if (next !== undefined && folders[next] !== folders[i] && times[next]! - times[i]! <= replacedWithinMs) continue;
      expected.set(folders[i]!, (expected.get(folders[i]!) ?? 0) + 2 ** (-(now - times[i]!) / scoreHalfLifeMs));
    }
    for (let i = 0; i < total; i += 11) expected.set(folders[i]!, (expected.get(folders[i]!) ?? 0) + 2 ** (-(now - times[i]!) / scoreHalfLifeMs));

    let ticks = 0;
    let running = true;
    const spin = () => { ticks += 1; if (running) setImmediate(spin); };
    setImmediate(spin);
    const scores = await store.skillScores({ nowMs: now, harness: h1 });
    running = false;
    assert.equal(scores.size, expected.size);
    for (const [folder, score] of expected) assert.ok(Math.abs(scores.get(folder)! - score) < 1e-6 * Math.max(1, score), `${folder}: ${scores.get(folder)} against ${score}`);
    assert.ok(ticks >= total / sliceRows - 1, `the event loop ran ${ticks} times while ${Math.ceil(total / sliceRows)} slices were read`);
  });
});

test('a ranking is held for an hour, then rebuilt, and a new session rebuilds it at once', async () => {
  await withStore(async (store) => {
    let clock = Date.now();
    const snapshots = new RankSnapshots(() => clock);
    store.record(use('first'), clock - DAY);
    const held = await snapshots.get(h1, store);
    assert.deepEqual(held.order, ['first']);
    for (let i = 0; i < 3; i += 1) store.record(use('second'), clock - 1000 + i);
    clock += snapshotTtlMs - 1;
    assert.equal(await snapshots.get(h1, store), held, 'still the same snapshot a moment before the hour');
    assert.deepEqual((await snapshots.get(h1, store, true)).order, ['second', 'first'], 'a new session takes a fresh one');
    for (let i = 0; i < 4; i += 1) store.record(use('third'), clock);
    clock += snapshotTtlMs;
    assert.equal((await snapshots.get(h1, store)).order[0], 'third', 'after the hour it is rebuilt');
  });
});

test('two requests that arrive while a ranking is being built share it', async () => {
  await withStore(async (store) => {
    const snapshots = new RankSnapshots();
    store.record(use('only'), Date.now() - DAY);
    const [a, b] = await Promise.all([snapshots.get(h1, store), snapshots.get(h1, store)]);
    assert.equal(a, b);
  });
});

test('a harness with no rows is ranked from every harness, one with rows only from its own', async () => {
  await withStore(async (store) => {
    const now = Date.now();
    store.record(use('shared', h1), now - DAY);
    store.record(use('mine', h2), now - DAY);
    const snapshots = new RankSnapshots(() => now);
    assert.deepEqual((await snapshots.get(h2, store)).order, ['mine']);
    assert.deepEqual([...(await snapshots.get(h3, store)).order].sort(), ['mine', 'shared']);
  });
});

test('only the most recently asked-for harnesses keep a snapshot', async () => {
  await withStore(async (store) => {
    const snapshots = new RankSnapshots(() => 1_000);
    const first = await snapshots.get('h-0', store);
    for (let i = 1; i <= 70; i += 1) await snapshots.get(`h-${i}`, store);
    assert.notEqual(await snapshots.get('h-0', store), first, 'the oldest was dropped to stay bounded');
    assert.equal(await snapshots.get('h-70', store), await snapshots.get('h-70', store));
  });
});

test('recently installed skills are those a harness reported created or updated in the last 14 days, newest first', async () => {
  await withStore((store) => {
    const now = Date.now();
    const change = (name: string, action: 'created' | 'updated' | 'removed', agoMs: number, harness = h1) =>
      store.recordSkillChange({ host: 'claude', harness, action, source: 'workshop', name, workspace: null, agents: [], version: null, content_sha256: null }, now - agoMs);
    change('older', 'created', 5 * DAY);
    change('newer', 'updated', DAY);
    change('newer', 'created', 3 * DAY);
    change('stale', 'created', 15 * DAY);
    change('gone', 'removed', DAY);
    change('elsewhere', 'created', DAY, h2);
    assert.deepEqual(store.freshSkills({ nowMs: now, harness: h1, limit: 10 }), ['newer', 'older']);
    assert.deepEqual(store.freshSkills({ nowMs: now, harness: h1, limit: 1 }), ['newer']);
  });
});

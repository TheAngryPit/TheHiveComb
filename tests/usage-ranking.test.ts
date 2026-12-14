import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import test from 'node:test';
import { usagePath, type SkillChangeReport, type UsageStore } from '../src/gateway/usage.js';
import { callTool, post, rpc } from './fixtures/gateway.js';
import { DAY, HOUR, loads, meta, sleep, use, withRanking, type Caller, type Env } from './fixtures/ranking.js';

const modern = (method: string, params: Record<string, unknown> = {}) => rpc(method, { ...params, _meta: meta });
const bulk = (i: number) => `bulk-${String(i).padStart(3, '0')}`;

const changed = (store: UsageStore, caller: Caller, name: string, agoMs: number, action: SkillChangeReport['action'] = 'created') =>
  store.recordSkillChange({ host: caller.host, harness: caller.harness, action, source: 'workshop', name, workspace: null, agents: [], version: null, content_sha256: null }, Date.now() - agoMs);

const listed = async (env: Env, caller: Caller): Promise<string[]> =>
  (await post(env.port, modern('skills/list'), { token: caller.token })).json.result.skills.map((row: { frontmatter: { name: string } }) => row.frontmatter.name);

test('the listing is ordered by a decayed score of successful loads, not by recency', async () => {
  await withRanking(['aaa-unused', 'ancient', 'latest', 'often', 'reader', 'stale', 'zzz-described'], (store, [claude]) => {
    loads(store, claude!, 'often', 3 * DAY, 10);
    loads(store, claude!, 'latest', HOUR, 1);
    loads(store, claude!, 'stale', 20 * DAY, 6);
    loads(store, claude!, 'reader', 5 * DAY, 4, { op: 'read_resource' });
    loads(store, claude!, 'ancient', 100 * DAY, 40);
    loads(store, claude!, 'zzz-described', HOUR, 50, { op: 'describe' });
  }, async (env) => {
    assert.deepEqual(await listed(env, env.callers[0]!), ['often', 'reader', 'stale', 'latest', 'aaa-unused', 'ancient', 'zzz-described']);
  });
});

test('a load replaced by another skill within a minute does not count, unless another agent made it', async () => {
  await withRanking(['p-pair-a', 'q-pair-b', 'x-first', 'y-second'], (store, [claude]) => {
    for (let i = 0; i < 4; i += 1) {
      const at = Date.now() - (i + 1) * DAY;
      store.record(use(claude!, 'x-first'), at);
      store.record(use(claude!, 'y-second'), at + 20_000);
    }
    for (let i = 0; i < 3; i += 1) store.record(use(claude!, 'p-pair-a', { agent: 'a1' }), Date.now() - 2 * DAY + i * HOUR);
    for (let i = 0; i < 2; i += 1) store.record(use(claude!, 'q-pair-b', { agent: 'a2' }), Date.now() - 2 * DAY + i * HOUR + 5_000);
  }, async (env) => {
    assert.deepEqual(await listed(env, env.callers[0]!), ['y-second', 'p-pair-a', 'q-pair-b', 'x-first']);
  });
});

test('each harness is ranked by its own history, and one with none is ranked by everyone\'s', async () => {
  await withRanking(['alpha', 'beta', 'delta', 'gamma'], (store, [claude, codex]) => {
    loads(store, claude!, 'gamma', DAY, 5);
    loads(store, codex!, 'delta', DAY, 2);
  }, async (env) => {
    const [claude, codex, hermes] = env.callers;
    assert.deepEqual(await listed(env, claude!), ['gamma', 'alpha', 'beta', 'delta']);
    assert.deepEqual(await listed(env, codex!), ['delta', 'alpha', 'beta', 'gamma']);
    assert.deepEqual(await listed(env, hermes!), ['gamma', 'delta', 'alpha', 'beta']);
  });
});

test('a fifth of the listing is kept for skills installed or changed in the last 14 days, newest first', async () => {
  const folders = Array.from({ length: 130 }, (_, i) => bulk(i));
  await withRanking(folders, (store, [claude]) => {
    for (let i = 0; i < 100; i += 1) loads(store, claude!, bulk(i), (i + 1) * 60_000);
    changed(store, claude!, bulk(95), 30 * 60_000, 'updated');
    for (let i = 100; i < 125; i += 1) changed(store, claude!, bulk(i), (i - 99) * HOUR, i < 110 ? 'created' : 'updated');
    changed(store, claude!, bulk(125), 20 * DAY);
    changed(store, claude!, bulk(126), HOUR, 'removed');
  }, async (env) => {
    const expected = [...Array.from({ length: 80 }, (_, i) => bulk(i)), bulk(95), ...Array.from({ length: 19 }, (_, i) => bulk(100 + i))];
    assert.deepEqual(await listed(env, env.callers[0]!), expected);
  });
});

test('the order a harness is shown stays frozen until a new session, and nothing new is stored', async () => {
  await withRanking(['f-a', 'f-b', 'f-c'], (store, [claude]) => {
    loads(store, claude!, 'f-a', DAY, 5);
    loads(store, claude!, 'f-b', DAY, 3);
    loads(store, claude!, 'f-c', DAY, 1);
  }, async (env) => {
    const claude = env.callers[0]!;
    await listed(env, claude);
    await sleep(300);
    const before = await listed(env, claude);
    assert.deepEqual(before, ['f-a', 'f-b', 'f-c']);
    for (let i = 0; i < 20; i += 1) await post(env.port, modern('resources/read', { uri: 'skill://f-c/SKILL.md' }), { token: claude.token });
    await sleep(300);
    assert.deepEqual(await listed(env, claude), before, 'twenty new loads do not reorder a running session');
    await callTool(env.port, claude.token, 'search', { query: 'secret-launch-codes' });
    await sleep(200);
    await post(env.port, rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }), { token: claude.token });
    assert.deepEqual(await listed(env, claude), ['f-c', 'f-a', 'f-b'], 'a new session sees them');

    const raw = new DatabaseSync(usagePath(env.gateway), { readOnly: true });
    try {
      assert.deepEqual(raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name), ['hint_decision', 'run_finished', 'skill_activation', 'skill_change', 'skill_use']);
      assert.deepEqual(raw.prepare('PRAGMA table_info(skill_use)').all().map((row) => row.name), ['at', 'host', 'folder', 'hash', 'op', 'harness', 'agent']);
    } finally {
      raw.close();
    }
    for (const file of [usagePath(env.gateway), `${usagePath(env.gateway)}-wal`]) {
      const bytes = await fs.readFile(file).catch(() => Buffer.alloc(0));
      assert.equal(bytes.includes('secret-launch-codes'), false, `${path.basename(file)} holds no search text`);
    }
  });
});

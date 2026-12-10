import assert from 'node:assert/strict';
import test from 'node:test';
import { callTool, post, rpc } from './fixtures/gateway.js';
import { DAY, loads, sleep, withRanking, type Caller, type Env } from './fixtures/ranking.js';

const search = async (env: Env, caller: Caller, query: string): Promise<Array<{ name: string; handle: string; score: number }>> =>
  (await callTool(env.port, caller.token, 'search', { query })).json.result.structuredContent.candidates;
const names = async (env: Env, caller: Caller, query: string) => (await search(env, caller, query)).map((row) => row.name);
const newSession = (env: Env, caller: Caller) =>
  post(env.port, rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }), { token: caller.token });

const sorting = { 'alpha-sort': 'Use when sorting widgets by weight.', 'zeta-sort': 'Use when sorting widgets by weight.' };

test('between skills that match a query equally, the one this harness uses more comes first', async () => {
  await withRanking(['alpha-sort', 'zeta-sort'], (store, [claude, codex]) => {
    loads(store, claude!, 'zeta-sort', DAY, 3);
    loads(store, codex!, 'alpha-sort', DAY, 3);
  }, async (env) => {
    const [claude, codex] = env.callers;
    assert.deepEqual(await names(env, claude!, 'sorting widgets'), ['zeta-sort', 'alpha-sort']);
    assert.deepEqual(await names(env, codex!, 'sorting widgets'), ['alpha-sort', 'zeta-sort']);
  }, sorting);
});

test('heavy use never lifts a weak match above a strong one, and never makes a non-match appear', async () => {
  const descriptions = {
    'strong-fit': 'Use when you deploy a release through the release pipeline: deploy, release, pipeline.',
    'weak-fit': 'Use when notes happen to mention a deploy once.',
    'popular-unrelated': 'Use when baking bread at home.',
  };
  await withRanking(['popular-unrelated', 'strong-fit', 'weak-fit'], (store, [claude]) => {
    loads(store, claude!, 'weak-fit', 600_000, 500);
    loads(store, claude!, 'popular-unrelated', 600_000, 900);
  }, async (env) => {
    const claude = env.callers[0]!;
    const found = await search(env, claude, 'deploy release pipeline');
    assert.deepEqual(found.map((row) => row.name), ['strong-fit', 'weak-fit']);
    assert.deepEqual(await names(env, claude, 'astronomy'), [], 'a query nothing matches finds nothing however much anything is used');
  }, descriptions);
});

test('use raises a match by at most 15% of its lexical score', async () => {
  let unused = 0;
  await withRanking(['alpha-sort', 'zeta-sort'], () => undefined, async (env) => {
    unused = (await search(env, env.callers[0]!, 'sorting widgets'))[0]!.score;
  }, sorting);
  assert.ok(unused > 0);
  await withRanking(['alpha-sort', 'zeta-sort'], (store, [claude]) => loads(store, claude!, 'zeta-sort', 600_000, 300), async (env) => {
    const [first] = await search(env, env.callers[0]!, 'sorting widgets');
    assert.equal(first!.name, 'zeta-sort');
    assert.ok(first!.score > unused, 'use raised it');
    assert.ok(first!.score <= unused * 1.15 + 0.01, `${first!.score} against ${unused}`);
  }, sorting);
});

test('a search sees the ranking its session was given, not loads made since', async () => {
  await withRanking(['alpha-sort', 'zeta-sort'], () => undefined, async (env) => {
    const claude = env.callers[0]!;
    assert.deepEqual(await names(env, claude, 'sorting widgets'), ['alpha-sort', 'zeta-sort']);
    for (let i = 0; i < 10; i += 1) {
      const [zeta] = await search(env, claude, 'zeta-sort');
      await callTool(env.port, claude.token, 'load', { handle: zeta!.handle });
    }
    await sleep(300);
    assert.deepEqual(await names(env, claude, 'sorting widgets'), ['alpha-sort', 'zeta-sort'], 'unchanged mid-session');
    await newSession(env, claude);
    assert.deepEqual(await names(env, claude, 'sorting widgets'), ['zeta-sort', 'alpha-sort'], 'a new session sees them');
  }, sorting);
});

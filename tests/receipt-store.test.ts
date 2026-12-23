import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { UsageStore, type Activation } from '../src/gateway/usage.js';

const harness = 'claude-0123456789abcdef';
const revision = `sha256:${'a'.repeat(64)}`;
const activation = (overrides: Partial<Activation> = {}): Activation => ({
  host: 'claude', harness, agent: 'agent-a', session: 'session-1', run: 'run-1', folder: 'alpha-design', revision,
  revisionStatus: 'complete', source: 'native_read', toolCall: 'call-1', delivered: false,
  activation: '11111111-1111-4111-8111-111111111111', ...overrides,
});

async function inGateway(run: (dir: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'receipt-store-'));
  await fs.chmod(dir, 0o700);
  try { await run(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('migration from v7 preserves old activation receipts and marks their revision status unknown', async () => {
  await inGateway(async (dir) => {
    const file = path.join(dir, 'usage.sqlite');
    await fs.writeFile(file, '', { mode: 0o600 });
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE skill_activation (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, host TEXT NOT NULL, harness TEXT, agent TEXT,
      run_id TEXT, skill_id TEXT NOT NULL, skill_revision TEXT, activation_id TEXT NOT NULL, activation_source TEXT NOT NULL, tool_call_id TEXT, delivered INTEGER NOT NULL);
      INSERT INTO skill_activation VALUES (1, 100, 'claude', '${harness}', 'agent-a', 'run-1', 'alpha-design', '${revision}',
        '11111111-1111-4111-8111-111111111111', 'native_read', 'call-1', 1);
      CREATE TABLE hint_decision (id INTEGER PRIMARY KEY, at INTEGER, harness TEXT);
      PRAGMA user_version = 7;`);
    old.close();

    const store = await UsageStore.openWritable(dir);
    try {
      const replay = store.replayRun(harness, 'run-1');
      assert.equal(store.version, 8);
      assert.equal(replay.activations.length, 1);
      assert.deepEqual([replay.activations[0]!.session_id, replay.activations[0]!.revision_status], [null, 'unknown']);
    } finally { store.close(); }
  });
});

test('retries deduplicate on stable run identity and only promote delivery', async () => {
  await inGateway(async (dir) => {
    const store = await UsageStore.openWritable(dir);
    try {
      store.recordActivation(activation(), 100);
      store.recordActivation(activation({ activation: '22222222-2222-4222-8222-222222222222', delivered: true }), 200);
      store.recordActivation(activation({ activation: '33333333-3333-4333-8333-333333333333', delivered: false }), 300);
      store.recordActivation(activation({ activation: '44444444-4444-4444-8444-444444444444', toolCall: 'call-2' }), 400);
      store.recordActivation(activation({ activation: '55555555-5555-4555-8555-555555555555', revision: `sha256:${'b'.repeat(64)}` }), 500);

      const replay = store.replayRun(harness, 'run-1');
      assert.equal(replay.activations.length, 3);
      assert.deepEqual(replay.activations.map((row) => row.tool_call_id), ['call-1', 'call-2', 'call-1']);
      assert.deepEqual(replay.activations[0] && [replay.activations[0].at, replay.activations[0].delivered], [100, 1]);
      assert.equal(replay.activations[0]!.revision_status, 'complete');
      assert.equal(replay.activations[2]!.skill_revision, `sha256:${'b'.repeat(64)}`);
      assert.equal(replay.finished, null);
    } finally { store.close(); }
  });
});

test('null session is part of the retry identity and preload never stores a tool call', async () => {
  await inGateway(async (dir) => {
    const store = await UsageStore.openWritable(dir);
    try {
      store.recordActivation(activation({ session: null, run: 'run-null-session' }), 100);
      store.recordActivation(activation({ session: null, run: 'run-null-session', activation: '22222222-2222-4222-8222-222222222222' }), 200);
      store.recordActivation(activation({ session: null, run: 'run-preload', source: 'preload', toolCall: 'call-ignored' }), 300);
      store.recordActivation(activation({ session: null, run: 'run-preload', source: 'preload', toolCall: null, activation: '33333333-3333-4333-8333-333333333333' }), 400);

      const noSession = store.replayRun(harness, 'run-null-session').activations;
      const preloads = store.replayRun(harness, 'run-preload').activations;
      assert.equal(noSession.length, 1);
      assert.deepEqual([noSession[0]!.session_id, noSession[0]!.tool_call_id], [null, 'call-1']);
      assert.equal(preloads.length, 1);
      assert.deepEqual([preloads[0]!.activation_source, preloads[0]!.tool_call_id], ['preload', null]);
    } finally { store.close(); }
  });
});

test('run completion is replayable without inferring an outcome and clear/retention remove its marker', async () => {
  await inGateway(async (dir) => {
    const store = await UsageStore.openWritable(dir);
    try {
      store.recordActivation(activation({ run: 'run-finished' }), 100);
      store.recordRunFinished({ host: 'claude', harness, agent: 'agent-a', session: null, run: 'run-finished' }, 200);
      store.recordRunFinished({ host: 'claude', harness, agent: 'agent-a', session: null, run: 'run-finished' }, 300);
      const replay = store.replayRun(harness, 'run-finished');
      assert.equal(replay.activations.length, 1);
      assert.deepEqual(replay.finished && [replay.finished.at, replay.finished.session_id], [300, null]);
      assert.equal('outcome' in (replay.finished ?? {}), false);

      store.maintain({ now: 300 + 181 * 24 * 60 * 60 * 1000, batch: 10 });
      assert.equal(store.replayRun(harness, 'run-finished').finished, null);
      store.recordRunFinished({ host: 'claude', harness, agent: 'agent-a', session: null, run: 'run-finished' }, 300);
      store.clear();
      assert.equal(store.replayRun(harness, 'run-finished').finished, null);
    } finally { store.close(); }
  });
});

test('receipt writes do not affect usage summaries or skill scores', async () => {
  await inGateway(async (dir) => {
    const store = await UsageStore.openWritable(dir);
    try {
      const before = await store.skillScores({ nowMs: 1_000, harness });
      store.recordActivation(activation(), 100);
      store.recordRunFinished({ host: 'claude', harness, agent: 'agent-a', session: 'session-1', run: 'run-1' }, 200);
      assert.deepEqual(await store.skillScores({ nowMs: 1_000, harness }), before);
      assert.deepEqual(store.summary({ sinceMs: 0, host: 'claude', limit: 10 }), []);
    } finally { store.close(); }
  });
});

test('failed delivery followed by retries counts usage once on success', async () => {
  await inGateway(async (dir) => {
    const store = await UsageStore.openWritable(dir);
    const use = { host: 'claude', harness, agent: 'agent-a', folder: 'alpha-design', hash: 'a'.repeat(32), op: 'native_read' as const };
    try {
      store.recordActivation(activation(), 100, use);
      assert.equal(store.count(), 0);
      store.recordActivation(activation({ delivered: true }), 200, use);
      store.recordActivation(activation({ delivered: true }), 300, use);
      store.recordActivation(activation(), 400, use);
      assert.equal(store.count(), 1);
      assert.equal(store.replayRun(harness, 'run-1').activations[0]!.delivered, 1);
    } finally { store.close(); }
  });
});

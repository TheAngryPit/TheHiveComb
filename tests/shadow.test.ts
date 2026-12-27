import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { UsageStore } from '../src/gateway/usage.js';
import { cli } from './fixtures/gateway.js';

const harness = 'claude-0123456789abcdef';
const revA = `sha256:${'a'.repeat(64)}`;
const revB = `sha256:${'b'.repeat(64)}`;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('shadow reports same-harness complete revision evidence once per finished run without altering live rank', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-shadow-'));
  const gatewayDir = path.join(root, 'gateway');
  const now = Date.now();
  const store = await UsageStore.openWritable(gatewayDir);
  try {
    store.record({ host: 'claude', harness, agent: 'main', folder: 'alpha-design', hash: 'a'.repeat(32), op: 'load' }, now - 2_000);
    store.record({ host: 'claude', harness, agent: 'main', folder: 'beta-security', hash: 'b'.repeat(32), op: 'load' }, now - 1_500);
    const receipt = (id: number, folder: string, revision: string | null, revisionStatus: 'complete' | 'partial' | 'unknown', run: string | null, delivered = true, source: 'shortcut' | 'vault_load' = 'shortcut', at = now - 2_000) =>
      store.recordActivation({ host: 'claude', harness, agent: 'main', session: 'session-1', folder, revision, revisionStatus, run, source, delivered, toolCall: null, activation: uuid(id) }, at);
    const finish = (run: string, at: number) => store.recordRunFinished({ host: 'claude', harness, agent: 'main', session: 'session-1', run }, at);

    receipt(1, 'alpha-design', revA, 'complete', 'run-1', true, 'shortcut', now - 2_000);
    receipt(2, 'alpha-design', revA, 'complete', 'run-1', true, 'vault_load', now - 1_900);
    receipt(3, 'beta-security', revA, 'complete', 'run-1', true, 'shortcut', now - 1_500);
    finish('run-1', now - 1_000);
    receipt(4, 'alpha-design', revB, 'complete', 'run-2', true, 'shortcut', now - 800);
    finish('run-2', now - 500);
    receipt(5, 'undelivered', revA, 'complete', 'run-3', false, 'shortcut', now - 700);
    finish('run-3', now - 600);
    receipt(6, 'partial', null, 'partial', 'run-4', true, 'shortcut', now - 600);
    finish('run-4', now - 500);
    receipt(7, 'missing-run', revA, 'complete', null, true, 'shortcut', now - 500);
    receipt(8, 'unfinished', revA, 'complete', 'run-5', true, 'shortcut', now - 400);
    finish('run-5', now - 450);
    receipt(9, 'after-finish', revA, 'complete', 'run-5', true, 'shortcut', now - 300);
    store.recordActivation({ host: 'openclaw', harness: 'openclaw-0123456789abcdef', agent: 'main', session: 'session-1', folder: 'other-harness',
      revision: revA, revisionStatus: 'complete', run: 'other-run', source: 'shortcut', delivered: true, toolCall: null, activation: uuid(10) }, now - 200);
    store.recordRunFinished({ host: 'openclaw', harness: 'openclaw-0123456789abcdef', agent: 'main', session: 'session-1', run: 'other-run' }, now - 100);

    const comparisonTime = Date.now();
    const before = await store.skillScores({ nowMs: comparisonTime, harness });
    const result = cli(['shadow', '--gateway-dir', gatewayDir, '--harness-id', harness]);
    assert.equal(result.exit, 0);
    assert.equal(result.body.reason, 'shadow_ranked');
    assert.deepEqual(result.body.shadow.counts, {
      receipts: 9, eligible: 3, undelivered: 1, incomplete_revision: 1, missing_run: 1, unfinished_run: 2, duplicate: 1,
    });
    assert.equal(result.body.shadow.skills[0].skill, 'alpha-design');
    assert.equal(result.body.shadow.skills[0].revisions, 2);
    assert.equal(result.body.shadow.rows.filter((row: { skill: string }) => row.skill === 'alpha-design').length, 2);
    assert.equal(result.body.shadow.rows.some((row: { skill: string }) => row.skill === 'other-harness'), false);
    assert.equal(result.body.comparison.find((row: { skill: string }) => row.skill === 'alpha-design').current_rank, null,
      'the live 60-second replacement rule still suppresses alpha after beta was chosen');
    assert.equal(result.body.comparison.find((row: { skill: string }) => row.skill === 'alpha-design').shadow_rank, 1,
      'the shadow keeps both skills from the completed multi-skill run');
    assert.match(result.body.shadow.formula, /unique completed run, skill and revision/);
    assert.deepEqual(await store.skillScores({ nowMs: comparisonTime, harness }), before, 'a shadow read leaves live use ranking untouched');
    assert.equal(result.body.harness_id, harness, 'the report identifies the only harness included');
  } finally {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('shadow rejects an unknown harness and reports absent usage without creating a database', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-shadow-empty-'));
  try {
    const invalid = cli(['shadow', '--gateway-dir', root, '--harness-id', 'not-an-id']);
    assert.equal(invalid.body.reason, 'invalid_arguments');
    const empty = cli(['shadow', '--gateway-dir', root, '--harness-id', harness]);
    assert.equal(empty.body.reason, 'no_usage_yet');
    await assert.rejects(fs.stat(path.join(root, 'usage.sqlite')), { code: 'ENOENT' });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('shadow evidence handles empty and ineligible receipts and selects the earliest duplicate', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comb-shadow-evidence-'));
  const store = await UsageStore.openWritable(path.join(root, 'gateway'));
  const now = 2_000_000_000_000;
  try {
    const empty = { receipts: 0, eligible: 0, undelivered: 0, incomplete_revision: 0, missing_run: 0, unfinished_run: 0, duplicate: 0 };
    assert.deepEqual(store.shadowEvidence(harness, 0, now), { counts: empty, rows: [] });
    const receipt = (id: number, at: number, run: string | null, delivered = true) => store.recordActivation({
      host: 'claude', harness, agent: 'main', session: 's', folder: 'alpha-design', revision: revA,
      revisionStatus: 'complete', run, source: id === 4 ? 'preload' : id % 2 ? 'shortcut' : 'vault_load', delivered, toolCall: null, activation: uuid(id),
    }, at);
    receipt(1, now - 100, null, false);
    assert.deepEqual(store.shadowEvidence(harness, 0, now), { counts: { ...empty, receipts: 1, undelivered: 1 }, rows: [] });
    receipt(2, now - 2000, 'r');
    receipt(3, now - 1000, 'r');
    receipt(4, now - 2000, 'r');
    store.recordRunFinished({ host: 'claude', harness, agent: 'main', session: 's', run: 'r' }, now);
    const evidence = store.shadowEvidence(harness, 0, now);
    assert.deepEqual(evidence.counts, { ...empty, receipts: 4, eligible: 1, undelivered: 1, duplicate: 2 });
    assert.equal(evidence.rows.length, 1);
    const row = evidence.rows[0]!;
    assert.equal(Object.getPrototypeOf(row), null);
    assert.deepEqual(Object.keys(row).sort(), ['revision', 'runs', 'score', 'skill']);
    assert.equal(row.skill, 'alpha-design');
    assert.equal(row.revision, revA);
    assert.equal(row.runs, 1);
    assert.ok(Math.abs(row.score - 2 ** (-2000 / (14 * 24 * 60 * 60 * 1000))) < 1e-12);
  } finally {
    store.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

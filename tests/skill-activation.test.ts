import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { OwnerVault } from '../src/vault/skills.js';
import { UsageStore } from '../src/gateway/usage.js';
import { cli, type Reply } from './fixtures/gateway.js';
import { bundleRevision, prompt, readActivations, withGateway } from './fixtures/preload-env.js';

const sure = { pick: 'alpha-design', p: 0.95, anyFits: 0.95 };
const toolUse = 'claudecode/toolUseId';

const load = (env: { call: (method: string, params: unknown) => Promise<Reply> }, name: string, meta: Record<string, unknown> = {}) =>
  env.call('tools/call', { name: 'load', arguments: { name }, _meta: meta });

test('a vault load leaves a receipt with the tool call id the host gave and a revision of the whole bundle', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const reply = await load(env, 'alpha-design', { [toolUse]: 'toolu_01ABC' });
    assert.equal(reply.json.result.isError ?? false, false);
    const [row] = await env.activations(1);
    assert.equal(row!.activation_source, 'vault_load');
    assert.equal(row!.skill_id, 'alpha-design');
    assert.equal(row!.tool_call_id, 'toolu_01ABC');
    assert.equal(row!.run_id, null, 'a load carries no run');
    assert.equal(row!.delivered, 1);
    assert.equal(row!.host, 'claude');
    assert.equal(row!.skill_revision, await bundleRevision(path.join(env.vault, 'alpha-design')));
    assert.match(String(row!.activation_id), /^[0-9a-f-]{36}$/);
  });
});

test('a load that names no tool call, or one that is not a plain id, is recorded with none', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    await load(env, 'alpha-design');
    await load(env, 'alpha-design', { [toolUse]: 'has spaces and a \n newline' });
    await load(env, 'alpha-design', { [toolUse]: 7 });
    const rows = await env.activations(3);
    assert.deepEqual(rows.map((row) => row.tool_call_id), [null, null, null]);
  });
});

test('searching, describing and reading a file are not activations', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    await env.call('tools/call', { name: 'search', arguments: { query: 'landing page typography' } });
    const described = await env.call('tools/call', { name: 'describe', arguments: { name: 'alpha-design' } });
    assert.ok(described.json.result);
    assert.deepEqual(await env.activations(0), []);
  });
});

test('same receipt replay remains idempotent while distinct delegated readers count separately', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const read = async (delegate_id: string) => env.call('theangryskills/skill_read', { name: 'alpha-design', session_id: 'shared', run: 'shared-run', tool_call_id: 'same-call', context_id: 'ctx', delegate_id }, 'openclaw');
    await read('a');
    await env.activations(1);
    await read('a');
    await read('b');
    assert.equal((await env.activations(2)).length, 2);
    await read('b');
    assert.equal((await env.activations(0)).length, 2);
  });
});

test('a skill the harness read from its own list leaves a native_read receipt with the run and tool call it reports', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const read = await env.call('theangryskills/skill_read', { name: 'alpha-design', run: 'run-7', tool_call_id: 'call-9' }, 'openclaw');
    assert.deepEqual(read.json.result, { status: 'ok', recorded: true });
    const missing = await env.call('theangryskills/skill_read', { name: 'no-such-skill', run: 'run-7' }, 'openclaw');
    assert.deepEqual(missing.json.result, { status: 'ok', recorded: false });
    const [row, ...rest] = await env.activations(1);
    assert.deepEqual(rest, []);
    assert.deepEqual([row!.activation_source, row!.skill_id, row!.run_id, row!.tool_call_id, row!.delivered, row!.host], ['native_read', 'alpha-design', 'run-7', 'call-9', 1, 'openclaw']);
    assert.equal(row!.skill_revision, null);
    assert.equal(row!.revision_status, 'unknown');
  });
});

test('a preload whose reply never reached the host is recorded as not delivered', async () => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await withGateway({ answer: { ...sure, hold }, preload: true }, async (env) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'theangryskills/hint', params: { message: prompt, run: 'gone' } });
    const request = http.request({ host: '127.0.0.1', port: env.port, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.tokens.claude}` } });
    request.on('error', () => {});
    request.end(body);
    while (env.model.seen.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    request.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    const [row] = await env.activations(1);
    assert.deepEqual([row!.activation_source, row!.delivered, row!.run_id], ['preload', 0, 'gone']);
  });
});

test('receipts do not move the usage ranking, and nothing they add feeds a score', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    for (let i = 0; i < 3; i += 1) await load(env, 'beta-security');
    await env.activations(3);
    const nowMs = Date.now();
    const scoresOf = async () => {
      const store = await UsageStore.openReadOnly(env.gatewayDir);
      try { return [...(await store!.skillScores({ nowMs, harness: env.ids.claude })).entries()].sort(); } finally { store?.close(); }
    };
    const useRows = () => {
      const db = new DatabaseSync(path.join(env.gatewayDir, 'usage.sqlite'), { readOnly: true });
      try { return db.prepare('SELECT folder, op FROM skill_use ORDER BY rowid').all(); } finally { db.close(); }
    };
    const before = { scores: await scoresOf(), uses: useRows() };
    assert.deepEqual(before.uses.map((row) => row.folder), ['beta-security', 'beta-security', 'beta-security']);
    assert.deepEqual(before.scores.map(([folder]) => folder), ['beta-security']);
    for (let i = 0; i < 4; i += 1) assert.equal((await env.hint({ message: `${prompt} ${i}`, run: `r${i}` })).why, 'preload');
    await env.activations(7);
    assert.deepEqual(await scoresOf(), before.scores, 'four preloads of alpha-design changed no score');
    assert.deepEqual(useRows(), before.uses, 'and added no use');
  });
});

test('neither the prompt nor the key is ever stored', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    const secret = 'PROMPT-CANARY-4417';
    const reply = await env.hint({ message: `${prompt} ${secret}`, run: 'r1' });
    assert.equal(reply.why, 'preload');
    await load(env, 'alpha-design');
    await env.activations(2);
    const files = (await fs.readdir(env.gatewayDir)).filter((name) => name.startsWith('usage.sqlite'));
    assert.ok(files.length > 0);
    for (const name of files) {
      const bytes = await fs.readFile(path.join(env.gatewayDir, name));
      assert.ok(!bytes.includes(secret), `${name} holds the prompt`);
      assert.ok(!bytes.includes('ts-test-key'), `${name} holds the key`);
      assert.ok(!bytes.includes('ALPHA-BODY-CANARY'), `${name} holds skill text`);
    }
  });
});

test('a store from before receipts is migrated in place and keeps every row it had', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'usage-v6-'));
  const gatewayDir = path.join(dir, 'gateway');
  await fs.mkdir(gatewayDir, { mode: 0o700 });
  const file = path.join(gatewayDir, 'usage.sqlite');
  await fs.writeFile(file, '', { mode: 0o600 });
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE skill_use (at INTEGER NOT NULL, host TEXT NOT NULL, folder TEXT NOT NULL, hash TEXT NOT NULL, op TEXT NOT NULL, harness TEXT, agent TEXT);
    CREATE TABLE hint_decision (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, host TEXT NOT NULL, harness TEXT, rubric TEXT NOT NULL, model TEXT, predict_model TEXT, action TEXT NOT NULL, folder TEXT, leads TEXT, why TEXT, signals TEXT, calls INTEGER, ms INTEGER, loaded_folder TEXT, loaded_at INTEGER, outcome TEXT, agent TEXT, trigger TEXT);
    CREATE TABLE skill_change (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, host TEXT NOT NULL, harness TEXT, action TEXT NOT NULL, source TEXT NOT NULL, name TEXT NOT NULL, workspace TEXT, agents TEXT, version TEXT, content_sha256 TEXT);
    INSERT INTO skill_use VALUES (1800000000000, 'claude', 'alpha-design', '${'a'.repeat(32)}', 'load', NULL, NULL);
    PRAGMA user_version = 6;`);
  old.close();
  try {
    const store = await UsageStore.openWritable(gatewayDir);
    try {
      assert.equal(store.count(), 1, 'the old row is still there');
      store.recordActivation({ host: 'claude', folder: 'alpha-design', revision: `sha256:${'b'.repeat(64)}`, source: 'vault_load', delivered: true, run: null, toolCall: null, activation: '11111111-1111-4111-8111-111111111111' });
    } finally { store.close(); }
    const rows = await readActivations(gatewayDir, 1);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.skill_id, 'alpha-design');
    const read = await UsageStore.openReadOnly(gatewayDir);
    try { assert.equal(read!.version, 8); } finally { read?.close(); }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('anything that is not exactly an activation is ignored, never stored', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'usage-v7-'));
  try {
    const store = await UsageStore.openWritable(path.join(dir, 'gateway'));
    try {
      const good = { host: 'claude', folder: 'alpha-design', revision: `sha256:${'c'.repeat(64)}`, source: 'preload' as const, delivered: true, run: 'session-1', toolCall: null, activation: '22222222-2222-4222-8222-222222222222' };
      store.recordActivation({ ...good, folder: '../escape' });
      store.recordActivation({ ...good, host: 'Not A Host' });
      store.recordActivation({ ...good, activation: 'not-a-uuid' });
      store.recordActivation({ ...good, source: 'preload', toolCall: 'toolu_made_up' });
      store.recordActivation({ ...good, revision: 'sha256:short', run: 'bad run id', activation: '33333333-3333-4333-8333-333333333333' });
    } finally { store.close(); }
    const rows = await readActivations(path.join(dir, 'gateway'), 2);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]!.tool_call_id, null, 'a preload never carries a tool call id, whatever it is handed');
    assert.deepEqual([rows[1]!.skill_revision, rows[1]!.run_id], [null, null], 'a revision or run that is not well formed is dropped, the receipt stays');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('OpenClaw retries count once and a finished run can be replayed independently of another run in its session', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    for (const run of ['first', 'first', 'second']) {
      const result = await env.call('tools/call', { name: 'load', arguments: { name: 'alpha-design' },
        _meta: { session_id: 'shared', run, tool_call_id: 'call-1' } }, 'openclaw');
      assert.equal(result.json.result.isError ?? false, false);
    }
    await env.activations(2);
    const finished = await env.call('theangryskills/run_finished', { session_id: 'shared', run: 'first' }, 'openclaw');
    assert.equal(finished.json.result.status, 'ok');
    const store = await UsageStore.openReadOnly(env.gatewayDir);
    assert.ok(store);
    try {
      const replay = store.replayRun(env.ids.openclaw, 'first');
      assert.equal(replay.activations.length, 1);
      assert.equal(replay.activations[0]?.session_id, 'shared');
      assert.equal(replay.activations[0]?.tool_call_id, 'call-1');
      assert.ok(replay.finished);
      const result = cli(['replay', '--gateway-dir', env.gatewayDir, '--harness-id', env.ids.openclaw, '--run-id', 'first']);
      assert.equal(result.exit, 0);
      assert.equal(result.body.activations.length, 1);
      assert.equal(result.body.activations[0].revision_status, 'complete');
      assert.ok(result.body.finished);
      assert.equal(result.body.outcome, undefined);
      assert.equal(store.replayRun(env.ids.openclaw, 'second').activations.length, 1);
    } finally { store.close(); }
  });
});

test('replayed reads count once per correlated session, and failed reads count nothing', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const event = { name: 'alpha-design', run: 'run-7', tool_call_id: 'call-9', session_id: 'session-1' };
    await env.call('theangryskills/skill_read', event, 'openclaw');
    await env.call('theangryskills/skill_read', event, 'openclaw');
    await env.call('theangryskills/skill_read', { ...event, session_id: 'session-2' }, 'openclaw');
    await env.call('theangryskills/skill_read', { ...event, name: 'missing' }, 'openclaw');
    const rows = await env.activations(2);
    assert.equal(rows.length, 2);
    const db = new DatabaseSync(path.join(env.gatewayDir, 'usage.sqlite'), { readOnly: true });
    try { assert.equal(db.prepare("SELECT count(*) AS n FROM skill_use WHERE op = 'native_read'").get()!.n, 0); } finally { db.close(); }
  });
});

test('replayed vault loads do not duplicate usage across correlated calls', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const meta = { run: 'run-8', session_id: 'session-1', [toolUse]: 'call-8' };
    await load(env, 'alpha-design', meta);
    await load(env, 'alpha-design', meta);
    await load(env, 'missing', meta);
    await env.activations(1);
    const db = new DatabaseSync(path.join(env.gatewayDir, 'usage.sqlite'), { readOnly: true });
    try { assert.equal(db.prepare("SELECT count(*) AS n FROM skill_use WHERE op = 'load'").get()!.n, 1); } finally { db.close(); }
  });
});

test('native reads do not claim a hint from a different or unidentified session', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    await env.hint({ message: prompt, session_id: 'a', run: 'r1' }, 'openclaw');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await env.call('theangryskills/skill_read', { name: 'alpha-design', session_id: 'b', run: 'r2', tool_call_id: 'c2' }, 'openclaw');
    await env.activations(1);
    const db = new DatabaseSync(path.join(env.gatewayDir, 'usage.sqlite'), { readOnly: true });
    try { assert.equal(db.prepare('SELECT outcome FROM hint_decision ORDER BY id DESC LIMIT 1').get()!.outcome, null); } finally { db.close(); }
  });
});

test('gateway hint and same-session exact vault revision receive credit', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const view = { 'theangryskills/view': { agent: 'aegis' } };
    const hint = await env.hint({ message: prompt, session_id: 'a', _meta: view }, 'openclaw');
    assert.equal(hint.action, 'hint');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await env.call('tools/call', { name: 'load', arguments: { name: 'alpha-design' }, _meta: { ...view, session_id: 'a', run: 'r1', tool_call_id: 'c1' } }, 'openclaw');
    await env.activations(1);
    await env.call('tools/call', { name: 'load', arguments: { name: 'alpha-design' }, _meta: { ...view, session_id: 'a', run: 'r1', tool_call_id: 'c1' } }, 'openclaw');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const db = new DatabaseSync(path.join(env.gatewayDir, 'usage.sqlite'), { readOnly: true });
    try { assert.equal(db.prepare('SELECT outcome FROM hint_decision ORDER BY id DESC LIMIT 1').get()!.outcome, 'followed'); assert.equal(db.prepare("SELECT count(*) AS n FROM skill_use WHERE op = 'load'").get()!.n, 1); } finally { db.close(); }
  });
});

test('gateway hints require matching identity and complete revision before credit', async () => {
  for (const mismatch of ['session', 'agent', 'missing', 'revision', 'delegate', 'bad-delegate'] as const) {
    await withGateway({ answer: sure, preload: false }, async (env) => {
      const view = { 'theangryskills/view': { agent: 'aegis' } };
      assert.equal((await env.hint({ message: prompt, session_id: 'a', _meta: view }, 'openclaw')).action, 'hint');
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (mismatch === 'revision') await fs.appendFile(path.join(env.vault, 'alpha-design', 'SKILL.md'), '\nchanged\n');
      const meta = { ...(mismatch === 'bad-delegate' ? { delegate_id: 'bad space' } : {}), ...(mismatch === 'delegate' ? { delegate_id: 'other' } : {}), ...(mismatch === 'agent' ? { 'theangryskills/view': { agent: 'other' } } : view), ...(mismatch === 'missing' ? {} : { session_id: mismatch === 'session' ? 'b' : 'a' }), run: 'r1', tool_call_id: 'c1' };
      await env.call('tools/call', { name: 'load', arguments: { name: 'alpha-design' }, _meta: meta }, 'openclaw');
      await env.activations(1);
      const db = new DatabaseSync(path.join(env.gatewayDir, 'usage.sqlite'), { readOnly: true });
      try { assert.equal(db.prepare('SELECT outcome FROM hint_decision ORDER BY id DESC LIMIT 1').get()!.outcome, null, mismatch); } finally { db.close(); }
    });
  }
});

test('schema 8 migrates old hints without inventing their session or revision', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'usage-v8-'));
  const gateway = path.join(dir, 'gateway');
  try {
    const setup = await UsageStore.openWritable(gateway);
    setup.recordHint({ host: 'openclaw', harness: 'openclaw-0123456789abcdef', agent: 'aegis', rubric: 'old', model: 'model', action: 'hint', folder: 'alpha-design' });
    setup.close();
    const old = new DatabaseSync(path.join(gateway, 'usage.sqlite'));
    old.exec('ALTER TABLE hint_decision DROP COLUMN session_id; ALTER TABLE hint_decision DROP COLUMN skill_revision; ALTER TABLE hint_decision DROP COLUMN recipient_hash; ALTER TABLE skill_activation DROP COLUMN recipient_hash; PRAGMA user_version = 8;');
    old.close();
    const migrated = await UsageStore.openWritable(gateway);
    assert.equal(migrated.version, 8);
    migrated.close();
    const db = new DatabaseSync(path.join(gateway, 'usage.sqlite'), { readOnly: true });
    try {
      const row = db.prepare('SELECT session_id, skill_revision, outcome FROM hint_decision').get()!;
      assert.deepEqual({ ...row }, { session_id: null, skill_revision: null, outcome: null });
    } finally { db.close(); }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('native same-session reads retain unknown revision and cannot credit a vault hint', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const view = { 'theangryskills/view': { agent: 'aegis' } };
    await env.hint({ message: prompt, session_id: 'a', _meta: view }, 'openclaw');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await env.call('theangryskills/skill_read', { name: 'alpha-design', session_id: 'a', run: 'r1', tool_call_id: 'c1', _meta: view }, 'openclaw');
    const [activation] = await env.activations(1);
    assert.equal(activation!.revision_status, 'unknown');
    assert.equal(activation!.skill_revision, null);
    const db = new DatabaseSync(path.join(env.gatewayDir, 'usage.sqlite'), { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT outcome FROM hint_decision ORDER BY id DESC LIMIT 1').get()!.outcome, null);
      assert.equal(db.prepare("SELECT count(*) AS n FROM skill_use WHERE op = 'native_read'").get()!.n, 0);
    } finally { db.close(); }
  });
});

test('host hint records cannot assert a skill revision', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const view = { 'theangryskills/view': { agent: 'aegis' } };
    await env.call('theangryskills/hint_record', { action: 'hint', skill: 'alpha-design', session_id: 'a', revision: `sha256:${'a'.repeat(64)}`, skill_revision: `sha256:${'a'.repeat(64)}`, _meta: view }, 'openclaw');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const db = new DatabaseSync(path.join(env.gatewayDir, 'usage.sqlite'), { readOnly: true });
    try { assert.equal(db.prepare('SELECT skill_revision FROM hint_decision ORDER BY id DESC LIMIT 1').get()!.skill_revision, null); } finally { db.close(); }
  });
});

test('a change during revision capture invalidates the hint before it reaches the agent', async t => {
  await withGateway({ answer: sure, preload: false }, async env => {
    const original = OwnerVault.prototype.revisionEvidence;
    t.mock.method(OwnerVault.prototype, 'revisionEvidence', async function (this: OwnerVault, skill: Parameters<typeof original>[0]) {
      const evidence = await original.call(this, skill);
      await fs.appendFile(path.join(env.vault, 'alpha-design', 'SKILL.md'), '\nchanged during capture\n');
      return evidence;
    });
    const answer = await env.hint({ message: prompt, session_id: 'a', _meta: { 'theangryskills/view': { agent: 'aegis' } } }, 'openclaw');
    assert.equal(answer.reason, 'skill_changed');
    assert.equal(answer.skill, undefined);
  });
});

test('OpenClaw composite call ids distinguish calls and deduplicate retries on both receipt paths', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    for (const tool_call_id of ['call_read|fc_1', 'call_read|fc_1', 'call_read|fc_2', 'call_read||fc_2']) {
      const meta = { session_id: 's', run: 'r', tool_call_id };
      await env.call('theangryskills/skill_read', { name: 'alpha-design', ...meta }, 'openclaw');
      await env.call('tools/call', { name: 'load', arguments: { name: 'alpha-design' }, _meta: meta }, 'openclaw');
    }
    const rows = await env.activations(6);
    for (const source of ['native_read', 'vault_load']) {
      assert.deepEqual(rows.filter(row => row.activation_source === source).map(row => row.tool_call_id), ['call_read|fc_1', 'call_read|fc_2', null]);
    }
  });
});

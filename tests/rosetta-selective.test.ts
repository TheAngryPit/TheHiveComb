import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { OwnerVault } from '../src/vault/skills.js';
import { withGateway } from './fixtures/preload-env.js';
import { cli, post, rpc } from './fixtures/gateway.js';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { selectiveAdvice, selectiveIndexAllowed, selectiveIndexDigest } from '../src/gateway/rosetta-selective.js';

const rows = [{ folder: 'alpha', name: 'alpha', hash: 'abc', aliases: ['landing page layout', 'landing page typography'] }, { folder: 'beta', name: 'beta', hash: 'def', aliases: ['security audit'] }];

test('index approval binds the complete scoped rows and requires a private owner file', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'selective-index-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const digest = selectiveIndexDigest(rows);
  assert.equal(digest, selectiveIndexDigest([...rows].reverse()));
  assert.notEqual(digest, selectiveIndexDigest(rows.slice(0, 1)));
  assert.notEqual(digest, selectiveIndexDigest([{ ...rows[0]!, aliases: ['landing page layout'] }, rows[1]!]));
  assert.equal(await selectiveIndexAllowed(dir, digest), false);
  const file = path.join(dir, 'rosetta-advisory.json');
  await fs.writeFile(file, JSON.stringify({ version: 1, hashes: [], selectiveIndices: [digest] }), { mode: 0o600 });
  assert.equal(await selectiveIndexAllowed(dir, digest), true);
  await fs.chmod(file, 0o644);
  assert.equal(await selectiveIndexAllowed(dir, digest), false);
  await fs.chmod(file, 0o600);
  await fs.writeFile(file, JSON.stringify({ version: 1, hashes: [] }));
  assert.equal(await selectiveIndexAllowed(dir, digest), false);
  await fs.writeFile(file, JSON.stringify({ version: 1, hashes: [], selectiveIndices: [digest, 'bad'] }));
  assert.equal(await selectiveIndexAllowed(dir, digest), false);
});

test('the unvalidated selective decision defers', () => {
  assert.equal(selectiveAdvice('The landing page typography and layout. What should the team do?', [], rows), false);
});

type GatewayEnv = Parameters<Parameters<typeof withGateway>[1]>[0];
type Approved = { env: GatewayEnv; message: string; owner: OwnerVault; file: string; revision: string; index: NonNullable<ReturnType<OwnerVault['selectiveRows']>> };

async function approved(t: TestContext, run: (input: Approved) => Promise<void>, body?: string) {
  const { writePreloadConfig } = await import('../src/gateway/preload.js');
  const { readTerms, writeTerms } = await import('../src/vault/terms.js');
  const { bundleRevision, writeVault } = await import('./fixtures/preload-env.js');
  const flags = ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST', 'THEHIVECOMB_ROSETTA_SELECTIVE'] as const;
  const old = flags.map(name => process.env[name]);
  t.after(() => flags.forEach((name, i) => { if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i]; }));
  for (const name of flags) process.env[name] = '1';
  const description = 'A library card was returned with a broken magnetic stripe.';
  const message = `${description} What should I do?`;
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95, anyFits: 0.95 }, before: async ({ vault, gatewayDir }) => {
    await writeVault(vault, { alphaDescription: description, ...(body ? { alphaBody: body } : {}) });
    const owner = new OwnerVault(vault, undefined, undefined, true);
    await owner.refresh(true);
    const alpha = owner.all().find(skill => skill.name === 'alpha-design');
    assert.ok(alpha);
    await writeTerms(gatewayDir, new Map([[alpha.hash, { terms: ['broken magnetic stripe', 'returned library card', 'replace broken library card'], model: 'fixture', at: 0 }]]));
  } }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true, codex: true });
    const revision = await bundleRevision(path.join(env.vault, 'alpha-design'));
    const owner = new OwnerVault(env.vault, undefined, () => readTerms(env.gatewayDir), true);
    await owner.refresh(true);
    const index = owner.selectiveRows();
    assert.ok(index);
    const file = path.join(env.gatewayDir, 'rosetta-advisory.json');
    await fs.writeFile(file, JSON.stringify({ version: 1, hashes: [revision], selectiveIndices: [selectiveIndexDigest(index)] }), { mode: 0o600 });
    await run({ env, message, owner, file, revision, index });
  });
}

async function hermesHint(env: GatewayEnv, message: string) {
  const enrolled = cli(['enroll', '--gateway-dir', env.gatewayDir, '--mode', 'owner-vault', '--host', 'hermes', '--vault-root', env.vault]);
  assert.equal(enrolled.exit, 0);
  const identities = await Promise.all(['alpha-design', 'beta-security'].map(async name => [name, createHash('sha256').update(await fs.readFile(path.join(env.vault, name, 'SKILL.md'))).digest('hex')]));
  return (await post(env.port, rpc('theangryskills/hint', { message, preload: 'only', session: 'hermes', _meta: { 'theangryskills/view': { only: identities, model_invocable: true } } }), { token: enrolled.body.token })).json.result;
}

test('approved selective gateway route respects each host, the flag, scope and revocation', async (t) => {
  const { readTerms, writeTerms } = await import('../src/vault/terms.js');
  await approved(t, async ({ env, message, owner, file, revision, index }) => {
    for (const host of ['claude', 'openclaw', 'codex'] as const) {
      const answer = await env.hint({ message, preload: 'auto', session: host }, host);
      assert.equal(answer.skill, 'alpha-design');
      assert.equal(answer.calls, 0, host);
      if (host === 'codex') assert.match(answer.text, /who acts/);
    }
    const hermes = await hermesHint(env, message);
    assert.equal(hermes.skill, 'alpha-design');
    assert.equal(hermes.calls, 0);
    const hidden = await env.hint({ message, _meta: { 'theangryskills/view': { agent: 'limited', except: ['alpha-design'] } } });
    assert.notEqual(hidden.skill, 'alpha-design');
    process.env.THEHIVECOMB_ROSETTA_SELECTIVE = '0';
    await env.hint({ message, session: 'disabled' });
    const afterDisabled = env.model.seen.length;
    assert.ok(afterDisabled >= 1);
    process.env.THEHIVECOMB_ROSETTA_SELECTIVE = '1';
    await fs.writeFile(file, JSON.stringify({ version: 1, hashes: [revision] }), { mode: 0o600 });
    await env.hint({ message, session: 'revoked' });
    assert.equal(env.model.seen.length, afterDisabled + 1);
    await fs.writeFile(file, JSON.stringify({ version: 1, hashes: [revision], selectiveIndices: [selectiveIndexDigest(index)] }), { mode: 0o600 });
    const terms = await readTerms(env.gatewayDir);
    const alpha = owner.all().find(skill => skill.name === 'alpha-design');
    assert.ok(alpha);
    terms.set(alpha.hash, { terms: ['broken magnetic stripe', 'returned library card', 'replace broken library card', 'additional phrase'], model: 'fixture', at: 1 });
    await writeTerms(env.gatewayDir, terms);
    const changed = await env.hint({ message, session: 'changed-index' });
    assert.notEqual(changed.calls, 0);
  });
});

test('Hermes gets the full approved procedure within its native preload limit', async (t) => {
  const body = 'Check the borrower.\n'.repeat(160) + 'Record the return.';
  await approved(t, async ({ env, message }) => {
    const reply = await hermesHint(env, message);
    assert.equal(reply.why, 'preload');
    assert.equal(reply.calls, 0);
    const skill = await fs.readFile(path.join(env.vault, 'alpha-design', 'SKILL.md'), 'utf8');
    assert.ok(reply.text.endsWith('\n\n' + skill));
    assert.equal(env.model.seen.length, 0);
  }, body);
});

test('a same-size companion change during the selective rescan invalidates the procedure', async (t) => {
  await approved(t, async ({ env, message }) => {
    const refresh = OwnerVault.prototype.refresh;
    let changed = false;
    t.mock.method(OwnerVault.prototype, 'refresh', async function (this: OwnerVault, force = false) {
      await refresh.call(this, force);
      if (force && !changed) {
        changed = true;
        await fs.writeFile(path.join(env.vault, 'alpha-design', 'refs', 'guide.md'), 'Guide for alpha-design');
      }
    });
    const answer = await env.hint({ message, preload: 'auto', session: 'changed-companion' }, 'openclaw');
    assert.equal(changed, true);
    assert.equal(answer.reason, 'skill_changed');
    assert.equal(answer.text, undefined);
  });
});

test('index review exposes scoped evidence without granting, running a provider or writing files', async (t) => {
  await approved(t, async ({ env, file, revision, index }) => {
    await fs.unlink(file);
    const review = ['index', '--gateway-dir', env.gatewayDir, '--vault-root', env.vault, '--skill'];
    const preview = cli([...review, 'alpha-design']);
    assert.equal(preview.exit, 0, preview.body.reason);
    assert.equal(preview.body.status, 'preview');
    assert.equal(preview.body.revision, revision);
    assert.equal(preview.body.selective_index, selectiveIndexDigest(index));
    assert.equal(preview.body.calls, 0);
    assert.equal(preview.body.authorized, undefined);
    assert.notEqual(cli([...review, 'alpha-design', '--apply']).exit, 0);
    assert.notEqual(cli([...review, 'unknown']).exit, 0);
    process.env.THEHIVECOMB_ROSETTA_SELECTIVE = '0';
    assert.notEqual(cli([...review, 'alpha-design']).exit, 0);
    assert.equal(env.model.seen.length, 0);
    await assert.rejects(fs.access(file), { code: 'ENOENT' });
  });
});

test('selective delivery guards procedural roles without expanding the Codex hook budget', async (t) => {
  await approved(t, async ({ env, message }) => {
    const selection = await env.hint({ message, preload: 'only', selection_only: true, session: 'selected' }, 'openclaw');
    assert.equal(selection.preserve_steps, true);
    assert.equal(selection.text, null);
    const answer = await env.hint({ message, preload: 'auto', session: 'long-codex' }, 'codex');
    assert.equal(answer.why, 'preload_reference');
    assert.ok(!answer.text.includes('Long guidance'));
  }, 'Long guidance: ' + 'ç'.repeat(1300));
});

test('the final local approval needs both the index and bundle in one current file', async t => {
  await approved(t, async ({ env, message, file, revision }) => {
    const refresh = OwnerVault.prototype.refresh;
    const evidence = OwnerVault.prototype.revisionEvidence;
    let rescanned = false, revoked = false;
    t.mock.method(OwnerVault.prototype, 'refresh', async function (this: OwnerVault, force = false) {
      await refresh.call(this, force);
      if (force) rescanned = true;
    });
    t.mock.method(OwnerVault.prototype, 'revisionEvidence', async function (this: OwnerVault, ...args: Parameters<typeof evidence>) {
      const current = await evidence.apply(this, args);
      if (rescanned && !revoked) {
        revoked = true;
        await fs.writeFile(file, JSON.stringify({ version: 1, hashes: [revision] }));
      }
      return current;
    });
    const answer = await env.hint({ message, preload: 'auto', session: 'revoked-after-rescan' }, 'openclaw');
    assert.equal(revoked, true);
    assert.equal(answer.reason, 'skill_changed');
    assert.equal(answer.text, undefined);
  });
});

test('reviewing a scoped index uses the registered vault and intersects the agent view', async t => {
  const { writeScope } = await import('../src/gateway/scope.js');
  await approved(t, async ({ env, index, file, revision, message }) => {
    const scoped = index.filter(row => row.name === 'alpha-design');
    assert.ok(index.length > scoped.length && scoped.length === 1);
    const review = ['index', '--gateway-dir', env.gatewayDir, '--vault-root', env.vault, '--skill', 'alpha-design'];
    const binding = ['--harness-id', env.ids.openclaw];
    const only = { only: ['alpha-design'] };
    const exact = ['--view-json', JSON.stringify(only)];
    const answer = cli([...review, ...binding, ...exact]);
    assert.equal(answer.exit, 0, answer.body.reason);
    assert.equal(answer.body.selective_index, selectiveIndexDigest(scoped));
    assert.equal(answer.body.automatic_skills, 1);
    const invalid = [exact, ['--harness-id', 'missing'], [...binding, '--view-json', '{}bad'],
      [...binding, '--view-json', '{"only":false}'], [...binding, '--view-json', '{"oly":["alpha-design"]}']];
    for (const flags of invalid) assert.notEqual(cli([...review, ...flags]).exit, 0);
    assert.notEqual(cli([...review.slice(0, 3), '--vault-root', env.gatewayDir, ...review.slice(5), ...binding]).exit, 0);
    assert.notEqual(cli([...review.slice(0, 5), ...binding, '--apply']).exit, 0);
    await fs.writeFile(file, JSON.stringify({ version: 1, hashes: [revision], selectiveIndices: [answer.body.selective_index] }));
    const got = await env.hint({ message, preload: 'auto', _meta: { 'theangryskills/view': only } }, 'openclaw');
    assert.equal(got.skill, 'alpha-design');
    assert.equal(got.calls, 0);
    await writeScope(env.gatewayDir, env.ids.openclaw, { folders: new Set(['alpha-design']), categories: new Set() });
    assert.equal(cli([...review, ...binding]).body.selective_index, selectiveIndexDigest(scoped));
    await writeScope(env.gatewayDir, env.ids.openclaw, { folders: new Set(), categories: new Set() });
    const denied = cli([...review, ...binding, ...exact]);
    assert.notEqual(denied.exit, 0);
    assert.equal(denied.body.revision, undefined);
    assert.equal(env.model.seen.length, 0);
  });
});

test('OpenClaw separate fallback can decline before sending any candidate descriptions', async t => {
  await approved(t, async ({ env }) => {
    env.model.setAnswer({ isTask: 0.02 });
    const answer = await env.hint({ message: 'Hello there!', preload: 'skip', trigger: 'user' }, 'openclaw');
    assert.equal(answer.action, 'quiet');
    assert.equal(env.model.seen.length, 1);
    assert.deepEqual(Object.keys(env.model.seen[0]!.body.questions).sort(), ['is_task', 'missing_context', 'named', 'prose']);
    env.model.setAnswer({ isTask: 0.95, fits: 0.97, p: 0.93 });
    await env.hint({ message: 'Could you look this up please?', preload: 'skip', trigger: 'user' }, 'openclaw');
    assert.ok(env.model.seen.some(entry => entry.body.questions.skill_r));
  });
});

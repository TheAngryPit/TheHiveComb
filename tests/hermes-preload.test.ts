import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { cli, post, rpc } from "./fixtures/gateway.js";
import { alphaBody, prompt, withGateway, viewKey, writeVault } from "./fixtures/preload-env.js";

async function nativeIdentity(vault: string, names: string[]) {
  return { only: await Promise.all(names.map(async name => [name, createHash('sha256').update(await fs.readFile(path.join(vault, name, 'SKILL.md'))).digest('hex')])), model_invocable: true };
}

test('Hermes preload requires native identity evidence before contacting the provider', async (t) => {
  const old = process.env.THEHIVECOMB_ROSETTA;
  t.after(() => { if (old === undefined) delete process.env.THEHIVECOMB_ROSETTA; else process.env.THEHIVECOMB_ROSETTA = old; });
  process.env.THEHIVECOMB_ROSETTA = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95 } }, async (env) => {
    const enrolled = cli(['enroll', '--gateway-dir', env.gatewayDir, '--mode', 'owner-vault', '--host', 'hermes', '--vault-root', env.vault]);
    for (const meta of [undefined, { [viewKey]: { only: ['alpha-design'] } }, { [viewKey]: { only: [['alpha-design', 'invalid']], model_invocable: true } }]) {
      const count = env.model.seen.length;
      const reply = await post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', ...(meta ? { _meta: meta } : {}) }), { token: enrolled.body.token });
      assert.ok(!JSON.stringify(reply.json).includes('ALPHA-BODY-CANARY'));
      assert.equal(env.model.seen.length, count);
    }
  });
});

test('Hermes identity remains bounded by enrollment and model invocability', async (t) => {
  const { writeScope } = await import('../src/gateway/scope.js');
  const old = process.env.THEHIVECOMB_ROSETTA;
  t.after(() => { if (old === undefined) delete process.env.THEHIVECOMB_ROSETTA; else process.env.THEHIVECOMB_ROSETTA = old; });
  process.env.THEHIVECOMB_ROSETTA = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95 } }, async (env) => {
    const enrolled = cli(['enroll', '--gateway-dir', env.gatewayDir, '--mode', 'owner-vault', '--host', 'hermes', '--vault-root', env.vault]);
    const ask = async () => post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: await nativeIdentity(env.vault, ['alpha-design']) } }), { token: enrolled.body.token });
    await writeScope(env.gatewayDir, enrolled.body.harness_id, { folders: new Set(), categories: new Set() });
    assert.ok(!JSON.stringify((await ask()).json).includes('ALPHA-BODY-CANARY'));
    assert.equal(env.model.seen.length, 0);
    await writeScope(env.gatewayDir, enrolled.body.harness_id, { folders: new Set(['alpha-design']), categories: new Set() });
    const file = path.join(env.vault, 'alpha-design', 'SKILL.md');
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('name: alpha-design', 'name: alpha-design\ndisable-model-invocation: true'));
    assert.ok(!JSON.stringify((await ask()).json).includes('ALPHA-BODY-CANARY'));
    assert.equal(env.model.seen.length, 0);
  });
});

test("Hermes needs both Rosetta and an explicit preload request and cannot bypass its view", async (t) => {
  const prior = process.env.THEHIVECOMB_ROSETTA;
  t.after(() => {
    if (prior === undefined) delete process.env.THEHIVECOMB_ROSETTA;
    else process.env.THEHIVECOMB_ROSETTA = prior;
  });
  for (const [enabled, long] of [[false, false], [true, false], [true, true]]) {
    process.env.THEHIVECOMB_ROSETTA = enabled ? "1" : "0";
    await withGateway({ preload: true, before: async ({ vault }) => { if (long) await writeVault(vault, { alphaBody: alphaBody.repeat(300) }); }, answer: { pick: "alpha-design", p: 0.95, anyFits: 0.95 } }, async (env) => {
      const result = cli(["enroll", "--gateway-dir", env.gatewayDir, "--mode", "owner-vault", "--host", "hermes", "--vault-root", env.vault]);
      assert.equal(result.exit, 0);
      const ask = async (params: object) => (await post(env.port, rpc("theangryskills/hint", { message: prompt, ...params }), { token: result.body.token })).json.result;
      assert.notEqual((await ask({})).why, "preload");
      const hidden = await ask({ preload: "only", _meta: { [viewKey]: { agent: "limited", except: ["alpha-design"] } } });
      assert.ok(!JSON.stringify(hidden).includes("ALPHA-BODY-CANARY"));
      const visible = await ask({ preload: "only", _meta: { [viewKey]: await nativeIdentity(env.vault, ["alpha-design"]) } });
      if (!enabled) assert.equal(visible.reason, "preload_not_configured");
      else {
        assert.equal(visible.why, long ? "preload_reference" : "preload");
        assert.match(visible.text, /mcp__theangry_skills__load \{"handle":/);
        assert.equal(visible.text.includes(alphaBody), !long);
      }
    });
  }
});

test("Hermes only exposes unique declared names to the router", async (t) => {
  const { promises: fs } = await import('node:fs');
  const path = await import('node:path');
  const prior = process.env.THEHIVECOMB_ROSETTA;
  t.after(() => { if (prior === undefined) delete process.env.THEHIVECOMB_ROSETTA; else process.env.THEHIVECOMB_ROSETTA = prior; });
  process.env.THEHIVECOMB_ROSETTA = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95 }, before: async ({ vault }) => {
    await fs.mkdir(path.join(vault, 'sample'));
    await fs.writeFile(path.join(vault, 'sample', 'SKILL.md'), '---\nname: disabled-other\ndescription: SECRET-EXCLUDED-METADATA\n---\nSECRET-EXCLUDED-BODY');
  } }, async (env) => {
    const enrolled = cli(['enroll', '--gateway-dir', env.gatewayDir, '--mode', 'owner-vault', '--host', 'hermes', '--vault-root', env.vault]);
    const result = await post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: await nativeIdentity(env.vault, ['alpha-design', 'sample']) } }), { token: enrolled.body.token });
    assert.equal(result.json.result.skill, 'alpha-design');
    assert.ok(!JSON.stringify(env.model.seen).includes('SECRET-EXCLUDED'));
    assert.ok(!JSON.stringify(env.model.seen).includes('disabled-other'));
  });
});

test('Hermes excludes ambiguous declared names and preview uses the same view', async (t) => {
  const { promises: fs } = await import('node:fs');
  const path = await import('node:path');
  const { OwnerVault } = await import('../src/vault/skills.js');
  const { writeTerms } = await import('../src/vault/terms.js');
  const flags = ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST', 'THEHIVECOMB_ROSETTA_SELECTIVE'] as const;
  const old = flags.map(name => process.env[name]);
  t.after(() => flags.forEach((name, i) => { if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i]; }));
  flags.forEach(name => { process.env[name] = '1'; });
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95 }, before: async ({ vault, gatewayDir }) => {
    for (const [folder, name, description] of [['sample', 'disabled-other', 'SECRET-FOLDER-METADATA'], ['copy', 'beta-security', 'SECRET-DUPLICATE-METADATA']]) {
      await fs.mkdir(path.join(vault, folder!));
      await fs.writeFile(path.join(vault, folder!, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\nbody`);
    }
    const owner = new OwnerVault(vault, undefined, undefined, true);
    await owner.refresh(true);
    const alpha = owner.all().find(skill => skill.name === 'alpha-design')!;
    await writeTerms(gatewayDir, new Map([[alpha.hash, { terms: ['landing page layout'], model: 'fixture', at: 0 }]]));
  } }, async (env) => {
    const enrolled = cli(['enroll', '--gateway-dir', env.gatewayDir, '--mode', 'owner-vault', '--host', 'hermes', '--vault-root', env.vault]);
    const view = { only: ['sample', 'beta-security', 'alpha-design'] };
    const reply = await post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: await nativeIdentity(env.vault, ['alpha-design', 'beta-security', 'sample']) } }), { token: enrolled.body.token });
    assert.equal(reply.json.result.skill, 'alpha-design');
    assert.ok(!JSON.stringify(env.model.seen).includes('SECRET-'));
    assert.ok(!JSON.stringify(env.model.seen).includes('beta-security'));
    const preview = cli(['index', '--gateway-dir', env.gatewayDir, '--vault-root', env.vault, '--skill', 'alpha-design', '--harness-id', enrolled.body.harness_id, '--view-json', JSON.stringify(view)]);
    assert.equal(preview.exit, 0, preview.body.reason);
    assert.equal(preview.body.automatic_skills, 1);
    const { createHash } = await import('node:crypto');
    const bytes = await fs.readFile(path.join(env.vault, 'alpha-design', 'SKILL.md'));
    const digest = createHash('sha256').update(bytes).digest('hex');
    const identity = { only: [['alpha-design', digest]], model_invocable: true };
    const previewIdentity = (candidate: object, harness = enrolled.body.harness_id) => cli(['index', '--gateway-dir', env.gatewayDir, '--vault-root', env.vault, '--skill', 'alpha-design', '--harness-id', harness, '--view-json', JSON.stringify(candidate)]);
    assert.equal(previewIdentity(identity).body.automatic_skills, 1);
    assert.equal(previewIdentity({ only: [['alpha-design', '0'.repeat(64)]], model_invocable: true }).body.reason, 'unique_automatic_skill_required');
    assert.equal(previewIdentity(identity, env.ids.claude).body.reason, 'invalid_view');
  });
});

test('Hermes cannot prove a declared name unique from a partial scan', async (t) => {
  const { promises: fs } = await import('node:fs');
  const path = await import('node:path');
  const prior = process.env.THEHIVECOMB_ROSETTA;
  t.after(() => { if (prior === undefined) delete process.env.THEHIVECOMB_ROSETTA; else process.env.THEHIVECOMB_ROSETTA = prior; });
  process.env.THEHIVECOMB_ROSETTA = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95 }, before: async ({ vault }) => {
    await fs.symlink(path.join(vault, 'missing'), path.join(vault, 'unreadable'));
  } }, async (env) => {
    const enrolled = cli(['enroll', '--gateway-dir', env.gatewayDir, '--mode', 'owner-vault', '--host', 'hermes', '--vault-root', env.vault]);
    const reply = await post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: await nativeIdentity(env.vault, ['alpha-design']) } }), { token: enrolled.body.token });
    assert.notEqual(reply.json.result.skill, 'alpha-design');
    assert.ok(!JSON.stringify(env.model.seen).includes('alpha-design'));
  });
});

test('Hermes identity view checks exact bytes before provider and response', async (t) => {
  const { promises: fs } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  const path = await import('node:path');
  const old = process.env.THEHIVECOMB_ROSETTA;
  t.after(() => { if (old === undefined) delete process.env.THEHIVECOMB_ROSETTA; else process.env.THEHIVECOMB_ROSETTA = old; });
  process.env.THEHIVECOMB_ROSETTA = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95 } }, async (env) => {
    const enrolled = cli(['enroll', '--gateway-dir', env.gatewayDir, '--mode', 'owner-vault', '--host', 'hermes', '--vault-root', env.vault]);
    const bytes = await fs.readFile(path.join(env.vault, 'alpha-design', 'SKILL.md'));
    const digest = createHash('sha256').update(bytes).digest('hex');
    const otherDigest = createHash('sha256').update(Buffer.concat([bytes, Buffer.from('different')])).digest('hex');
    const ask = async (only: unknown) => (await post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: { only, model_invocable: true } } }), { token: enrolled.body.token })).json.result;
    const mismatch = await ask([['alpha-design', otherDigest]]);
    assert.ok(!JSON.stringify(mismatch).includes('alpha-design'));
    assert.ok(!JSON.stringify(env.model.seen).includes('alpha-design'));
    const valid = await ask([['alpha-design', digest]]);
    assert.equal(valid.skill, 'alpha-design');
    assert.ok(!JSON.stringify(valid).includes(digest));
    const nonHint = await post(env.port, rpc('skills/list', { _meta: { [viewKey]: { only: [['alpha-design', digest]], model_invocable: true } } }), { token: enrolled.body.token });
    assert.ok(!JSON.stringify(nonHint.json).includes('alpha-design'));
    const otherHost = await env.call('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: { only: [['alpha-design', digest]], model_invocable: true } } });
    assert.ok(!JSON.stringify(otherHost.json).includes('alpha-design'));
    for (const bad of [[['alpha-design', digest], 'beta-security'], [['alpha-design', digest], ['alpha-design', digest]], [['alpha-design', digest.toUpperCase()]], [['alpha-design', digest], ['alpha-design', otherDigest]], Array.from({ length: 4001 }, () => ['alpha-design', digest])]) {
      const count = env.model.seen.length;
      const result = await ask(bad);
      assert.ok(!JSON.stringify(result).includes('alpha-design'));
      assert.equal(env.model.seen.length, count);
    }
    await ask([['alpha-design', digest]]);
    await fs.mkdir(path.join(env.vault, 'new-duplicate'));
    await fs.writeFile(path.join(env.vault, 'new-duplicate', 'SKILL.md'), '---\nname: alpha-design\ndescription: SECRET-NEW-DUPLICATE\n---\nother body');
    const beforeDuplicate = env.model.seen.length;
    const duplicate = await ask([['alpha-design', digest]]);
    assert.ok(!JSON.stringify(duplicate).includes('alpha-design'));
    assert.equal(env.model.seen.length, beforeDuplicate);
    assert.ok(!JSON.stringify(env.model.seen).includes('SECRET-NEW-DUPLICATE'));
  });
});

test('Hermes identity excludes duplicate declared names and rechecks during a decision', async (t) => {
  const { promises: fs } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  const path = await import('node:path');
  const { setTimeout: pause } = await import('node:timers/promises');
  const old = process.env.THEHIVECOMB_ROSETTA;
  t.after(() => { if (old === undefined) delete process.env.THEHIVECOMB_ROSETTA; else process.env.THEHIVECOMB_ROSETTA = old; });
  process.env.THEHIVECOMB_ROSETTA = '1';
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95, hold } }, async (env) => {
    const enrolled = cli(['enroll', '--gateway-dir', env.gatewayDir, '--mode', 'owner-vault', '--host', 'hermes', '--vault-root', env.vault]);
    const bytes = await fs.readFile(path.join(env.vault, 'alpha-design', 'SKILL.md'));
    const digest = createHash('sha256').update(bytes).digest('hex');
    const request = () => post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: { only: [['alpha-design', digest]], model_invocable: true } } }), { token: enrolled.body.token });
    const pending = request();
    try {
      for (let i = 0; i < 100 && !env.model.seen.length; i++) await pause(10);
      assert.ok(env.model.seen.length);
      await fs.mkdir(path.join(env.vault, 'duplicate'));
      await fs.writeFile(path.join(env.vault, 'duplicate', 'SKILL.md'), '---\nname: alpha-design\ndescription: SECRET-OTHER-PROFILE\n---\nSECRET-OTHER-BODY');
    } finally { release(); }
    const result = await pending;
    assert.equal(result.json.result.reason, 'skill_changed');
    assert.ok(!JSON.stringify(result.json).includes('alpha-design'));
    const count = env.model.seen.length;
    const duplicate = await request();
    assert.ok(!JSON.stringify(duplicate.json).includes('alpha-design'));
    assert.equal(env.model.seen.length, count);
    assert.ok(!JSON.stringify(env.model.seen).includes('SECRET-OTHER'));
  });
});

import assert from "node:assert/strict";
import test from "node:test";
import { cli, post, rpc } from "./fixtures/gateway.js";
import { alphaBody, prompt, withGateway, viewKey, writeVault } from "./fixtures/preload-env.js";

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
      const visible = await ask({ preload: "only" });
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
    const result = await post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: { only: ['sample', 'alpha-design'] } } }), { token: enrolled.body.token });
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
    const reply = await post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: view } }), { token: enrolled.body.token });
    assert.equal(reply.json.result.skill, 'alpha-design');
    assert.ok(!JSON.stringify(env.model.seen).includes('SECRET-'));
    assert.ok(!JSON.stringify(env.model.seen).includes('beta-security'));
    const preview = cli(['index', '--gateway-dir', env.gatewayDir, '--vault-root', env.vault, '--skill', 'alpha-design', '--harness-id', enrolled.body.harness_id, '--view-json', JSON.stringify(view)]);
    assert.equal(preview.exit, 0, preview.body.reason);
    assert.equal(preview.body.automatic_skills, 1);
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
    const reply = await post(env.port, rpc('theangryskills/hint', { message: prompt, preload: 'only', _meta: { [viewKey]: { only: ['alpha-design'] } } }), { token: enrolled.body.token });
    assert.notEqual(reply.json.result.skill, 'alpha-design');
    assert.ok(!JSON.stringify(env.model.seen).includes('alpha-design'));
  });
});

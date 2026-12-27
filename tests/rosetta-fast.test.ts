import assert from 'node:assert/strict';
import test from 'node:test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { writePreloadConfig } from '../src/gateway/preload.js';
import { bundleRevision, withGateway, writeVault } from './fixtures/preload-env.js';

test('opt-in arithmetic is quiet without inference, but task text is not arithmetic', async (t) => {
  const old = { ...process.env };
  t.after(() => { for (const name of ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST']) {
    if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name];
  } });
  process.env.THEHIVECOMB_ROSETTA = '1';
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95, anyFits: 0.95 } }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true });
    const quiet = await env.hint({ message: 'What is 4 + 5?' });
    assert.equal(quiet.action, 'quiet');
    assert.equal(quiet.why, 'arithmetic_only');
    assert.equal(env.model.seen.length, 0);
    await env.hint({ message: 'Calculate 4 + 5 and redesign the landing page' });
    assert.equal(env.model.seen.length, 1);
  });
});

test('an opt-in complete no-fit decision does not fan out', async (t) => {
  const old = { ...process.env };
  t.after(() => { for (const name of ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST']) {
    if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name];
  } });
  process.env.THEHIVECOMB_ROSETTA = '1';
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  await withGateway({ preload: true, answer: { anyFits: 0.05 } }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true });
    const result = await env.hint({ message: 'Tell me the weather tomorrow.' });
    assert.equal(result.action, 'quiet');
    assert.equal(result.why, 'no_fit');
    assert.equal(env.model.seen.length, 1);
  });
});


test('fast arithmetic requires both flags and progressive configuration', async (t) => {
  const old = { ...process.env };
  t.after(() => { for (const name of ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST']) {
    if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name];
  } });
  process.env.THEHIVECOMB_ROSETTA = '1';
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95, anyFits: 0.95 } }, async (env) => {
    await env.hint({ message: 'What is 4 + 5?' });
    assert.equal(env.model.seen.length, 1);
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true });
    process.env.THEHIVECOMB_ROSETTA_FAST = '0';
    await env.hint({ message: 'What is 4 + 6?' });
    assert.equal(env.model.seen.length, 2);
  });
});

function exactVault({vault}: {vault: string}) {
  return writeVault(vault, {alphaDescription: 'Polish landing page typography and layout.'});
}

test('only a complete approved description preloads locally', async (t) => {
  const old = { ...process.env };
  t.after(() => { for (const name of ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST']) {
    if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name];
  } });
  process.env.THEHIVECOMB_ROSETTA = '1';
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95, anyFits: 0.95 }, before: ({vault}) => writeVault(vault, {
    alphaDescription: 'Polish landing page typography and layout. Only for approved mockups.',
  }) }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true });
    const revision = await bundleRevision(path.join(env.vault, 'alpha-design'));
    await fs.writeFile(path.join(env.gatewayDir, 'rosetta-advisory.json'), JSON.stringify({ version: 1, hashes: [revision] }), { mode: 0o600 });
    const result = await env.hint({ message: 'Polish landing page typography and layout. Only for approved mockups.' });
    assert.equal(result.why, 'preload');
    assert.equal(result.skill, 'alpha-design');
    assert.equal(result.calls, 0);
    assert.equal(env.model.seen.length, 0);
    await env.hint({ message: 'Polish landing page typography and layout' });
    assert.equal(env.model.seen.length, 1, 'the first sentence omits a condition');
    await env.hint({ message: 'Do not polish landing page typography and layout. Only for approved mockups.' });
    assert.equal(env.model.seen.length, 2);
  });
});


test('local delivery requires an approved current bundle and respects the view', async (t) => {
  const old = { ...process.env };
  t.after(() => { for (const name of ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST']) {
    if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name];
  } });
  process.env.THEHIVECOMB_ROSETTA = '1';
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95, anyFits: 0.95 }, before: exactVault }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true });
    const request = 'Polish landing page typography and layout';
    await env.hint({ message: request });
    assert.equal(env.model.seen.length, 1);
    const revision = await bundleRevision(path.join(env.vault, 'alpha-design'));
    await fs.writeFile(path.join(env.gatewayDir, 'rosetta-advisory.json'), JSON.stringify({ version: 1, hashes: [revision] }), { mode: 0o600 });
    assert.equal((await env.hint({ message: request, session: 'approved' })).calls, 0);
    await fs.writeFile(path.join(env.vault, 'alpha-design', 'refs', 'guide.md'), 'changed companion');
    await env.hint({ message: request, session: 'changed' });
    assert.equal(env.model.seen.length, 2);
    const result = await env.hint({ message: request, _meta: { 'theangryskills/view': { agent: 'limited', except: ['alpha-design'] } } });
    assert.notEqual(result.skill, 'alpha-design');
  });
});


test('corrupt and unsupported advisory manifests never authorize local delivery', async (t) => {
  const old = { ...process.env };
  t.after(() => { for (const name of ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST']) {
    if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name];
  } });
  process.env.THEHIVECOMB_ROSETTA = '1';
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95, anyFits: 0.95 }, before: exactVault }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true });
    const revision = await bundleRevision(path.join(env.vault, 'alpha-design'));
    for (const data of ['{', JSON.stringify({ version: 2, hashes: [revision] }), JSON.stringify({ version: 1, hashes: [revision, 'bad'] })]) {
      await fs.writeFile(path.join(env.gatewayDir, 'rosetta-advisory.json'), data, { mode: 0o600 });
      await env.hint({ message: 'Polish landing page typography and layout' });
    }
    assert.equal(env.model.seen.length, 3);
  });
});


test('partial bundle evidence cannot authorize local delivery', async (t) => {
  const old = { ...process.env };
  t.after(() => { for (const name of ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST']) {
    if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name];
  } });
  process.env.THEHIVECOMB_ROSETTA = '1';
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95, anyFits: 0.95 }, before: async ({ vault }) => {
    await exactVault({vault});
    const dir = path.join(vault, 'alpha-design', 'refs');
    await Promise.all(Array.from({ length: 205 }, (_, i) => fs.writeFile(path.join(dir, `extra-${i}`), 'x')));
  } }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true });
    const revision = await bundleRevision(path.join(env.vault, 'alpha-design'));
    await fs.writeFile(path.join(env.gatewayDir, 'rosetta-advisory.json'), JSON.stringify({ version: 1, hashes: [revision] }), { mode: 0o600 });
    await env.hint({ message: 'Polish landing page typography and layout' });
    assert.equal(env.model.seen.length, 1);
  });
});

test('only an opted-in, well-separated shortlist shrinks the questions Jev actually evaluates', async (t) => {
  const prior = process.env.THEHIVECOMB_ROSETTA_FAST;
  t.after(() => {
    if (prior === undefined) delete process.env.THEHIVECOMB_ROSETTA_FAST;
    else process.env.THEHIVECOMB_ROSETTA_FAST = prior;
  });
  const { answerPreload } = await import('../src/gateway/preload.js');
  const { fakeSystemOne, privateKey } = await import('./fixtures/system-one.js');
  const key = await privateKey();
  const model = await fakeSystemOne({pick:'bridge'});
  t.after(async () => { await model.close(); await fs.rm(path.dirname(key), { recursive: true, force: true }); });
  const skills = [{ name: 'bridge', full: 'Translate captions' }, ...Array.from({ length: 60 }, (_, i) => ({ name:'item-' + i, full: 'Review a document' }))];
  const ranks = skills.map((row,i) => ({ name:row.name, hits:4, rareHits:2, score:200 / (i + 1) }));
  const run = async (rows: typeof ranks) => {
    const result = await answerPreload('Rever legendas traduzidas', skills, () => 'reference',
      {provider:'typesafe',key_file:key,base_url:model.url,model:'fixture',shortlist:true,progressive:true},
      {rosetta:true,signal:AbortSignal.timeout(2000),focus:['bridge'], ranked:rows});
    assert.equal(result.status, 'preload');
    const req = model.seen.at(-1)!.body;
    const names = Object.keys(req.state.skills);
    assert.ok(names.includes('bridge'));
    assert.deepEqual(Object.keys(req.questions.pick_a.criteria).sort(), [...names].sort());
    assert.deepEqual(Object.keys(req.questions.pick_b.criteria).sort(), [...names].sort());
    return names;
  };
  delete process.env.THEHIVECOMB_ROSETTA_FAST;
  assert.equal((await run(ranks)).length, skills.length);
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  const compact = await run([...ranks, { name:'hidden', hits:7, rareHits:7, score:1 }]);
  assert.ok(compact.length >= 3 && compact.length <= 16);
  assert.ok(!compact.includes('hidden'));
  assert.equal((await run(ranks.map(r => ({ ...r, score:1 })))).length, skills.length);
  assert.equal((await run(ranks.map(r => ({ ...r, hits:1 })))).length, skills.length);
});

test('partial decision scan cannot make a no-fit answer definitive', async (t) => {
  const old = { ...process.env };
  t.after(() => { for (const name of ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST', 'THEHIVECOMB_ROSETTA_SELECTIVE']) {
    if (old[name] === undefined) delete process.env[name]; else process.env[name] = old[name];
  } });
  process.env.THEHIVECOMB_ROSETTA = '1';
  process.env.THEHIVECOMB_ROSETTA_FAST = '1';
  process.env.THEHIVECOMB_ROSETTA_SELECTIVE = '1';
  await withGateway({ preload: true, answer: { anyFits: 0.05 }, before: async ({ vault }) => {
    await fs.symlink(path.join(vault, 'missing'), path.join(vault, 'unreadable'));
  } }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true, codex: true });
    await env.hint({ message: 'Tell me the weather tomorrow.' });
    assert.ok(env.model.seen.length > 1, 'partial scan must run the fallback router');
    const before = env.model.seen.length;
    await env.hint({ message: 'Tell me the weather tomorrow.', preload: 'auto' }, 'codex');
    assert.ok(env.model.seen.length > before + 1, 'Codex must also run the fallback router');
  });
});

test('only the full approved situation can use local advice on a complete scan', async (t) => {
  const { OwnerVault } = await import('../src/vault/skills.js');
  const { readTerms, writeTerms } = await import('../src/vault/terms.js');
  const { selectiveIndexDigest } = await import('../src/gateway/rosetta-selective.js');
  const flags = ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST', 'THEHIVECOMB_ROSETTA_SELECTIVE'] as const;
  const old = flags.map(name => process.env[name]);
  t.after(() => flags.forEach((name, i) => { if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i]; }));
  flags.forEach(name => { process.env[name] = '1'; });
  const description = 'A library card was returned with a broken magnetic stripe.';
  await withGateway({ preload: true, answer: { pick: 'alpha-design', p: 0.95 }, before: async ({ vault, gatewayDir }) => {
    await writeVault(vault, { alphaDescription: description });
    const owner = new OwnerVault(vault, undefined, undefined, true);
    await owner.refresh(true);
    const alpha = owner.all().find(skill => skill.name === 'alpha-design')!;
    await writeTerms(gatewayDir, new Map([[alpha.hash, { terms: ['broken magnetic stripe', 'returned library card', 'replace broken library card'], model: 'fixture', at: 0 }]]));
  } }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true });
    const owner = new OwnerVault(env.vault, undefined, () => readTerms(env.gatewayDir), true);
    await owner.refresh(true);
    const rows = owner.selectiveRows()!;
    const revision = await bundleRevision(path.join(env.vault, 'alpha-design'));
    await fs.writeFile(path.join(env.gatewayDir, 'rosetta-advisory.json'), JSON.stringify({ version: 1, hashes: [revision], selectiveIndices: [selectiveIndexDigest(rows)] }), { mode: 0o600 });
    const message = `${description} What should I do?`;
    const exact = await env.hint({ message, session: 'complete' });
    assert.equal(exact.calls, 0);
    assert.equal(exact.skill, 'alpha-design');
    await env.hint({ message: 'A library card was returned with a broken stripe. What should I do?', session: 'partial-wording' });
    assert.equal(env.model.seen.length, 1, 'a partial description still needs selection');
    await fs.symlink(path.join(env.vault, 'missing'), path.join(env.vault, 'unreadable'));
    const skillFile = path.join(env.vault, 'alpha-design', 'SKILL.md');
    await fs.writeFile(skillFile, await fs.readFile(skillFile));
    await env.hint({ message, session: 'partial' });
    assert.equal(env.model.seen.length, 2, 'partial scan must not use the approved selective index');
  });
});

test('Codex falls back when a fast no-fit decision covers only a focused subset', async (t) => {
  const flags = ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST'] as const;
  const old = flags.map(name => process.env[name]);
  t.after(() => flags.forEach((name, i) => { if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i]; }));
  flags.forEach(name => { process.env[name] = '1'; });
  await withGateway({ preload: true, answer: { anyFits: 0.05 }, before: async ({ vault }) => {
    for (let i = 0; i < 24; i++) {
      const name = `extra-${i}`;
      await fs.mkdir(path.join(vault, name));
      await fs.writeFile(path.join(vault, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${i === 0 ? 'Polish landing page typography and fonts' : i < 10 ? 'Polish landing page layout' : 'Review unrelated documents'}\n---\n# ${name}\n`);
    }
  } }, async (env) => {
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true, shortlist: true, codex: true, reuse: true });
    const request = { message: 'Polish landing page typography and fonts please', preload: 'auto', session: 'focused' };
    await env.hint(request, 'codex');
    const first = env.model.seen.length;
    assert.ok(Object.keys(env.model.seen[0]!.body.state.skills).length < 26, 'the preload model saw only a subset');
    assert.ok(first > 1, 'a subset rejection must fall back');
    await env.hint(request, 'codex');
    assert.ok(env.model.seen.length > first, 'a repeated subset rejection must also fall back');
  });
});

test('Codex stops at a single no-fit decision outside the progressive fast route', async (t) => {
  const flags = ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST'] as const;
  const old = flags.map(name => process.env[name]);
  t.after(() => flags.forEach((name, i) => { if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i]; }));
  for (const [rosetta, fast, progressive] of [[false, false, false], [false, true, true], [true, false, true], [true, true, false]] as const) {
    process.env.THEHIVECOMB_ROSETTA = rosetta ? '1' : '0';
    process.env.THEHIVECOMB_ROSETTA_FAST = fast ? '1' : '0';
    for (const incomplete of [false, true]) {
      await withGateway({ preload: true, answer: { anyFits: 0.05 }, before: async ({ vault }) => {
        if (incomplete) await fs.symlink(path.join(vault, 'missing'), path.join(vault, 'unreadable'));
      } }, async (env) => {
        await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive, codex: true });
        const answer = await env.hint({ message: 'Tell me the weather tomorrow.', preload: 'auto', session: 'regular' }, 'codex');
        assert.equal(env.model.seen.length, 1, JSON.stringify({ rosetta, fast, progressive, incomplete }));
        assert.equal(answer.why, 'no_fit');
      });
    }
  }
});

test('Codex reuses a complete rejection but falls back on an incomplete answer', async (t) => {
  const flags = ['THEHIVECOMB_ROSETTA', 'THEHIVECOMB_ROSETTA_FAST'] as const;
  const old = flags.map(name => process.env[name]);
  t.after(() => flags.forEach((name, i) => { if (old[i] === undefined) delete process.env[name]; else process.env[name] = old[i]; }));
  flags.forEach(name => { process.env[name] = '1'; });
  for (const incomplete of [false, true]) {
    await withGateway({ preload: true, answer: { anyFits: 0.05, ...(incomplete ? { drop: ['pick_b'] } : {}) } }, async (env) => {
      await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true, codex: true, reuse: true });
      const request = { message: 'Tell me the weather tomorrow.', preload: 'auto', session: 'rejection' };
      const first = await env.hint(request, 'codex');
      const count = env.model.seen.length;
      if (incomplete) assert.ok(count > 1, 'an incomplete rejection must fall back');
      else {
        assert.equal(first.why, 'no_fit');
        assert.equal(count, 1);
      }
      const second = await env.hint(request, 'codex');
      if (incomplete) assert.ok(env.model.seen.length > count, 'an incomplete rejection must not be reused to suppress fallback');
      else {
        assert.equal(second.why, 'no_fit');
        assert.equal(second.calls, 0);
        assert.equal(env.model.seen.length, count);
      }
    });
  }
});

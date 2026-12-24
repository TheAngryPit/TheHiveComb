import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ShortlistIndex } from '../src/gateway/shortlist-index.js';
import { revokeHarness } from '../src/gateway/registry.js';
import { writeScope } from '../src/gateway/scope.js';
import { cli } from './fixtures/gateway.js';
import { viewKey, withGateway, writeVault } from './fixtures/preload-env.js';

const extras = Array.from({length: 205}, (_, i) => 'garden-' + i);
async function before({vault}: {vault: string}) {
  for (const name of extras) {
    await fs.mkdir(path.join(vault, name));
    await fs.writeFile(path.join(vault, name, 'SKILL.md'), `---\nname: ${name}\ndescription: Retrieve garden receipts\n---\nPRIVATE-GARDEN`);
  }
}

function enable(env: {gatewayDir: string; keyFile: string; model: {url: string}}) {
  assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--shortlist', '--key-file', env.keyFile, '--base-url', env.model.url]).exit, 0);
}

const ask = (agent: string, except: string[], message = 'Typography authentication') =>
  ({message, preload: 'only', _meta: { [viewKey]: {agent, except} }});

test('large OpenClaw views isolate agents, revisions, harness scopes and restored grants before routing', async t => {
  const lookups = t.mock.method(ShortlistIndex.prototype, 'lookup');
  await withGateway({before, answer: {}, preload: true}, async env => {
    enable(env);
    const alpha = ask('a', ['beta-security']);
    const beta = ask('b', ['alpha-design']);
    for (const params of [alpha, alpha, beta, alpha]) {
      const expected = params === alpha ? 'alpha-design' : 'beta-security';
      const reply = await env.hint(params, 'openclaw');
      assert.equal(reply.skill, expected);
      assert.deepEqual(Object.keys(env.model.seen.at(-1)!.body.state.skills), [expected]);
      assert.doesNotMatch(reply.text, params === alpha ? /BETA-BODY|PRIVATE-GARDEN/ : /ALPHA-BODY|PRIVATE-GARDEN/);
    }
    const rows = lookups.mock.calls.map(call => call.result?.[0]);
    assert.ok(rows[0]?.length && rows[3]?.length);
    assert.equal(rows[1], rows[0], 'the second request reuses the visible posting');
    assert.notEqual(rows[3], rows[0], 'switching agents retires the previous view');
    const hideAlpha = { folders: new Set([...extras, 'beta-security']), categories: new Set<string>() };
    await writeScope(env.gatewayDir, env.ids.openclaw, hideAlpha);
    assert.equal((await env.hint(alpha, 'openclaw')).reason, 'no_preload');
    assert.equal(env.model.seen.length, 4);
    assert.equal((await env.hint(alpha, 'claude')).skill, 'alpha-design');
    await writeScope(env.gatewayDir, env.ids.openclaw, null);
    assert.equal((await env.hint(alpha, 'openclaw')).skill, 'alpha-design');
    await writeVault(env.vault, { alphaDescription: 'Novo catálogo de azulejos', alphaBody: 'REVISED-BODY' });
    assert.equal((await env.hint(alpha, 'openclaw')).reason, 'no_preload');
    assert.equal(env.model.seen.length, 6);
    const revised = await env.hint(ask('a', [], 'azulejos'), 'openclaw');
    assert.match(revised.text, /REVISED-BODY/);
    assert.equal(env.model.seen.length, 7);
    assert.deepEqual(Object.keys(env.model.seen.at(-1)!.body.state.skills), ['alpha-design']);
  });
});

test('a pending shortlisted response cannot deliver after token revocation', async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await withGateway({before, answer: {hold}, preload: true}, async env => {
    enable(env);
    const request = () => env.call('theangryskills/hint', ask('a', ['beta-security']), 'openclaw');
    const pending = request();
    try {
      for (let i = 0; i < 200 && !env.model.seen.length; i++) await new Promise(resolve => setTimeout(resolve, 10));
      assert.deepEqual(Object.keys(env.model.seen[0]!.body.state.skills), ['alpha-design']);
      assert.equal(await revokeHarness(env.gatewayDir, env.ids.openclaw), true);
    } finally { release(); }
    const reply = await pending;
    assert.equal(reply.status, 401);
    assert.doesNotMatch(JSON.stringify(reply.json), /ALPHA-BODY|alpha-design/);
    assert.equal((await request()).status, 401);
    assert.equal(env.model.seen.length, 1);
    assert.deepEqual(await env.activations(0), []);
  });
});

test('overlapping agent views keep independent shortlists while the first provider response is pending', async () => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await withGateway({before, answer: {hold}, preload: true}, async env => {
    enable(env);
    const pending = ['beta-security', 'alpha-design', 'beta-security', 'alpha-design'].map((hidden, i) =>
      env.hint(ask('agent-' + i, [hidden]), 'openclaw'));
    try {
      for (let i = 0; i < 250 && env.model.seen.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 10));
      const sent = env.model.seen.map(call => Object.keys(call.body.state.skills));
      assert.deepEqual(sent.sort(), [['alpha-design'], ['alpha-design'], ['beta-security'], ['beta-security']]);
    } finally { release(); }
    const replies = await Promise.all(pending);
    assert.deepEqual(replies.map(r => r.skill), ['alpha-design', 'beta-security', 'alpha-design', 'beta-security']);
  });
});

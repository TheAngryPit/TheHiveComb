import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { answerPreload, preloadBodyChars, readPreloadConfig } from '../src/gateway/preload.js';
import { cli } from './fixtures/gateway.js';
import { alphaBody, bundleRevision, prompt, viewKey, withGateway, writeVault } from './fixtures/preload-env.js';
import { fakeSystemOne, privateKey, type Answering } from './fixtures/system-one.js';

const sure: Answering = { pick: 'alpha-design', p: 0.95, anyFits: 0.95 };
const golden: Record<string, unknown> = JSON.parse(await fs.readFile(path.resolve('tests/fixtures/flag-off.golden.json'), 'utf8'));
const exact = (value: unknown) => JSON.stringify(value);

test('a sure router puts the skill in the hint reply after one Jev call and leaves one receipt', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    const reply = await env.hint({ message: prompt, run: 'session-1' });
    assert.equal(reply.status, 'ok');
    assert.equal(reply.action, 'hint');
    assert.equal(reply.skill, 'alpha-design');
    assert.equal(reply.why, 'preload');
    assert.equal(reply.rubric_version, 'preload-v4');
    assert.match(reply.text, /^Preloaded skill: alpha-design \(p_fit 0\.95, p_pick 0\.95\)\./);
    assert.ok(reply.text.endsWith(alphaBody), 'the whole SKILL.md follows the header');
    assert.equal(env.model.seen.length, 1, 'one Jev call carries the whole decision');

    const [asked] = env.model.seen;
    const questions = asked!.body.questions;
    assert.deepEqual(Object.keys(questions).sort(), ['any_fits', 'pick_a', 'pick_b']);
    assert.equal(questions.any_fits.type, 'noul');
    assert.deepEqual(Object.keys(questions.pick_a.criteria), ['alpha-design', 'beta-security']);
    assert.deepEqual(Object.keys(questions.pick_b.criteria), ['beta-security', 'alpha-design'], 'the same options in the other order');
    assert.deepEqual(questions.pick_a.criteria['alpha-design'], { does: 'Polish landing page typography and layout.', use_when: 'the page needs nicer fonts.', not_for: 'backend work.' });
    assert.deepEqual(questions.pick_a.criteria['beta-security'], { does: 'Audit authentication flows' });
    assert.equal(asked!.body.state.request, prompt);

    const [row] = await env.activations(1);
    assert.equal(row!.activation_source, 'preload');
    assert.equal(row!.skill_id, 'alpha-design');
    assert.equal(row!.run_id, 'session-1');
    assert.equal(row!.tool_call_id, null, 'a preload has no tool call and none is made up');
    assert.equal(row!.delivered, 1);
    assert.equal(row!.host, 'claude');
    assert.match(String(row!.activation_id), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.equal(row!.skill_revision, await bundleRevision(path.join(env.vault, 'alpha-design')));
    assert.ok(Math.abs(Number(row!.at) - Date.now()) < 60_000);
  });
});

test('the revision covers the whole skill bundle, not only SKILL.md', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    await env.hint({ message: prompt });
    await env.activations(1);
    await fs.writeFile(path.join(env.vault, 'alpha-design', 'refs', 'guide.md'), 'a changed guide');
    await env.hint({ message: prompt });
    const rows = await env.activations(2);
    assert.notEqual(rows[0]!.skill_revision, rows[1]!.skill_revision, 'a changed resource is a new revision');
    assert.equal(rows[1]!.skill_revision, await bundleRevision(path.join(env.vault, 'alpha-design')));
  });
});

test('only a complete body is preloaded, and a reference never counts as delivery', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    const file = path.join(env.vault, 'alpha-design', 'SKILL.md');
    const head = await fs.readFile(file, 'utf8');
    const hint = env.hint;
    for (const length of [preloadBodyChars - 1, preloadBodyChars]) {
      const body = head.padEnd(length - 4, 'a') + 'TAIL';
      await fs.writeFile(file, body);
      const reply = await hint({ message: prompt, session_id: 'bounded' });
      assert.equal(reply.why, 'preload');
      assert.ok(reply.text.endsWith(body));
    }
    await env.activations(2);
    const body = head.padEnd(7999, 'a') + '🐝';
    await fs.writeFile(file, body);
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--codex', '--key-file', env.keyFile, '--base-url', env.model.url]).exit, 0);
    let handle = '';
    for (const host of ['claude', 'codex', 'openclaw'] as const) {
      const params = { message: prompt, session_id: 'bounded', preload: host === 'openclaw' ? 'only' : 'auto', selection_only: host === 'openclaw' };
      const reply = await hint(params, host);
      assert.equal(reply.why, 'preload_reference');
      handle = reply.handle;
      assert.match(handle, /^v:[a-f0-9]{24}$/);
      if (host === 'openclaw') assert.equal(reply.text, null);
      else {
        assert.ok(reply.text.includes(handle));
        assert.doesNotMatch(reply.text, /ALPHA-BODY|aaaa|Preload cut/);
      }
      assert.equal((await env.hint(params, host)).handle, handle);
    }
    assert.equal((await env.activations(0)).length, 2);
    const load = async () => (await env.call('tools/call', { name: 'load', arguments: { handle } })).json.result.structuredContent;
    assert.equal((await load()).body, body);
    assert.equal((await env.activations(3))[2]!.activation_source, 'vault_load');
    await fs.writeFile(file, head);
    assert.notEqual((await load()).status, 'ok');
  });
});

test('same-run delegates are separate activations and repeated deliveries stay idempotent', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    const ask = (delegate_id: string) => env.hint({ message: prompt, session_id: 'shared', run: 'shared-run', context_id: 'same-context', delegate_id }, 'openclaw');
    assert.equal((await ask('a')).why, 'preload');
    await env.activations(1);
    assert.equal((await ask('b')).why, 'preload');
    assert.equal((await env.activations(2)).length, 2);
    assert.notEqual((await ask('b')).why, 'preload');
    assert.equal((await env.activations(2)).length, 2);
  });
});

test('deduplication isolates a delegate and a changed context in one session', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    const ask = (context_id: string, delegate_id: string) => env.hint({ message: prompt, session_id: 'shared', context_id, delegate_id });
    assert.equal((await ask('before', 'a')).why, 'preload');
    await env.activations(1);
    assert.notEqual((await ask('before', 'a')).why, 'preload');
    assert.equal((await ask('before', 'b')).why, 'preload');
    assert.equal((await ask('after', 'a')).why, 'preload');
    assert.equal((await env.activations(3)).length, 3);
  });
});

const fallbacks: Array<[string, Answering & { status?: number }]> = [
  ['unsure that any skill fits', { ...sure, anyFits: 0.5 }],
  ['sure that none fits', { ...sure, anyFits: 0.1 }],
  ['unsure which skill', { ...sure, pickP: 0.5 }],
  ['no answer to the fit question', { ...sure, drop: ['any_fits'] }],
  ['no answer to the pick questions', { ...sure, drop: ['pick_a', 'pick_b'] }],
  ['an error from TypeSafe', { ...sure, status: 500 }],
];

for (const [name, answer] of fallbacks) {
  for (const host of ['claude', 'openclaw'] as const) {
    test(`${name} on ${host}: the hint is byte-identical to what it is without preload, and no receipt is left`, async () => {
      let without = '';
      await withGateway({ answer, preload: false }, async (env) => { without = exact(await env.hint({ message: prompt, run: 'session-1' }, host)); });
      await withGateway({ answer, preload: true }, async (env) => {
        assert.equal(exact(await env.hint({ message: prompt, run: 'session-1' }, host)), without);
        assert.deepEqual(await env.activations(0), []);
      });
    });
  }
}

test('with the flag off, every host answers exactly as main did, and no preload question is ever asked', async () => {
  await withGateway({ answer: { pick: 'alpha-design' }, preload: false }, async (env) => {
    for (const host of ['claude', 'openclaw'] as const) {
      env.model.setAnswer({ pick: 'alpha-design', isTask: 0.95 });
      assert.equal(exact(await env.hint({ message: 'make the landing page fonts nicer' }, host)), exact(golden[`${host}.hint`]), `${host} hint`);
      env.model.setAnswer({ isTask: 0.05 });
      assert.equal(exact(await env.hint({ message: 'thanks!' }, host)), exact(golden[`${host}.quiet`]), `${host} quiet`);
    }
    const asked = env.model.seen.flatMap((request) => Object.keys(request.body.questions));
    assert.ok(!asked.includes('any_fits') && !asked.includes('pick_a') && !asked.includes('pick_b'));
    assert.deepEqual(await env.activations(0), []);
  });
});

test('Codex only preloads when its generated hook opts in, then falls back to the ordinary hint', async () => {
  let without = '';
  await withGateway({ answer: sure, preload: false }, async (env) => { without = exact(await env.hint({ message: prompt }, 'codex')); });
  await withGateway({ answer: sure, preload: true }, async (env) => {
    assert.equal(exact(await env.hint({ message: prompt }, 'codex')), without);
    assert.equal(exact(await env.hint({ message: prompt, preload: 'auto' }, 'codex')), without);
    assert.ok(!env.model.seen.some((request) => 'any_fits' in request.body.questions));
    env.model.seen.length = 0;
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--codex', '--key-file', env.keyFile, '--base-url', env.model.url]).exit, 0);
    const reply = await env.hint({ message: prompt, preload: 'auto', session_id: 'codex-session' }, 'codex');
    assert.equal(reply.why, 'preload');
    assert.equal(reply.skill, 'alpha-design');
    assert.doesNotMatch(reply.text, /p_fit|p_pick/);
    assert.equal(reply.signals.gates.p_fit, 0.95);
    assert.equal(reply.signals.gates.p_pick, 0.95);
    assert.ok(reply.text.endsWith(alphaBody));
    assert.equal(env.model.seen.length, 1);
    assert.equal(env.model.seen[0]!.body.state.request, prompt);
    assert.equal((await env.activations(1))[0]?.session_id, 'codex-session');
  });
  await withGateway({ answer: { pick: 'alpha-design', anyFits: 0.5 }, preload: true }, async (env) => {
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--codex', '--key-file', env.keyFile, '--base-url', env.model.url]).exit, 0);
    const reply = await env.hint({ message: prompt, preload: 'auto' }, 'codex');
    assert.equal(reply.status, 'ok');
    assert.equal(reply.action, 'hint');
    assert.notEqual(reply.why, 'preload');
    assert.equal(env.model.seen.filter(r => 'any_fits' in r.body.questions).length, 1);
  });
});

test('a confident Codex no-fit does not trigger a second search or a reminder', async () => {
  await withGateway({ answer: { ...sure, anyFits: 0.02 }, preload: true }, async (env) => {
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--codex', '--key-file', env.keyFile, '--base-url', env.model.url]).exit, 0);
    const reply = await env.hint({ message: 'What is a container?', preload: 'auto' }, 'codex');
    assert.equal(reply.action, 'quiet');
    assert.equal(reply.text, null);
    assert.equal(env.model.seen.length, 1);
  });
});

test('a turn that no person started is never preloaded', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    for (const trigger of ['cron', 'heartbeat', 'agent']) {
      const reply = await env.hint({ message: prompt, trigger }, 'openclaw');
      assert.notEqual(reply.why, 'preload', trigger);
    }
    assert.ok(!env.model.seen.some((request) => 'any_fits' in request.body.questions));
  });
});

test('a skill the conversation was already hinted or has loaded is not preloaded again', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    for (const seen of [{ hinted: ['alpha-design'], loaded: [] }, { hinted: [], loaded: ['alpha-design'] }]) {
      const reply = await env.hint({ message: prompt, seen }, 'openclaw');
      assert.notEqual(reply.why, 'preload', JSON.stringify(seen));
    }
    assert.deepEqual(await env.activations(0), []);
  });
});

test('OpenClaw: the router sees only the skills in the agent view, and only a visible skill can be preloaded', async () => {
  await withGateway({ answer: { pick: 'alpha-design', anyFits: 0.95 }, preload: true }, async (env) => {
    const view = { only: ['beta-security'], except: [], model_invocable: true, agent: 'main' };
    const reply = await env.hint({ message: prompt, run: 'run-9', _meta: { [viewKey]: view } }, 'openclaw');
    assert.deepEqual(Object.keys(env.model.seen[0]!.body.state.skills), ['beta-security'], 'alpha-design was never sent to Jev');
    assert.equal(reply.why, 'preload');
    assert.equal(reply.skill, 'beta-security');
    assert.match(reply.text, /BETA-BODY-CANARY/);
    assert.doesNotMatch(reply.text, /ALPHA-BODY-CANARY/);
    const rows = await env.activations(1);
    assert.deepEqual([rows[0]!.skill_id, rows[0]!.run_id, rows[0]!.agent, rows[0]!.host], ['beta-security', 'run-9', 'main', 'openclaw']);

    const hidden = await env.hint({ message: prompt, _meta: { [viewKey]: { only: ['alpha-design'], except: ['alpha-design'], model_invocable: true } } }, 'openclaw');
    assert.notEqual(hidden.why, 'preload');
    assert.equal(env.model.seen.filter((request) => 'any_fits' in request.body.questions).length, 1, 'nothing visible, nothing asked');
  });
});

test('OpenClaw: the harness scope narrows what is preloaded', async () => {
  await withGateway({ answer: { pick: 'alpha-design', anyFits: 0.95 }, preload: true }, async (env) => {
    const set = cli(['scope', '--gateway-dir', env.gatewayDir, '--harness-id', env.ids.openclaw, '--action', 'set', '--skill', 'beta-security', '--apply']);
    assert.equal(set.exit, 0, JSON.stringify(set.body));
    const reply = await env.hint({ message: prompt }, 'openclaw');
    assert.deepEqual(Object.keys(env.model.seen[0]!.body.state.skills), ['beta-security']);
    assert.equal(reply.skill, 'beta-security');
    const claude = await env.hint({ message: prompt }, 'claude');
    assert.equal(claude.skill, 'alpha-design', 'another harness keeps its own scope');
  });
});

test('a bare review request defers to the host without guessing the object or calling Jev', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    const ask = (message: string) => env.hint({ message, preload: 'only' }, 'openclaw');
    for (const message of ['Revê isto', '  REVÊ   ISTO!  ', 'Review this.', 'Review it?']) {
      assert.deepEqual(await ask(message), { status: 'unavailable', reason: 'no_preload' });
    }
    assert.equal(env.model.seen.length, 0);
    const complete = 'Revê isto: melhora a tipografia da landing page.';
    assert.equal((await ask(complete)).why, 'preload');
    assert.equal(env.model.seen.length, 1);
    assert.equal(env.model.seen[0]!.body.state.request, complete);
  });
});

test('preload-only asks for nothing else: when the router is not sure the answer says so and no hint is made', async () => {
  await withGateway({ answer: { ...sure, anyFits: 0.5 }, preload: true }, async (env) => {
    const reply = await env.hint({ message: prompt, preload: 'only' }, 'openclaw');
    assert.deepEqual(reply, { status: 'unavailable', reason: 'no_preload' });
    assert.equal(env.model.seen.length, 1, 'the hint rubric was not run');
  });
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const reply = await env.hint({ message: prompt, preload: 'only' }, 'openclaw');
    assert.deepEqual(reply, { status: 'unavailable', reason: 'preload_not_configured' });
    assert.equal(env.model.seen.length, 0);
  });
});

test('a TypeSafe error or timeout is an error, never a "no"', async () => {
  const key = await privateKey();
  const config = { provider: 'typesafe' as const, model: 'jev-latest', key_file: key };
  const skills = [{ name: 'alpha-design', full: 'Polish landing page typography and layout' }];
  const body = () => 'body';

  const failing = await fakeSystemOne({ status: 500 });
  try {
    assert.deepEqual(await answerPreload(prompt, skills, body, { ...config, base_url: failing.url }, { signal: AbortSignal.timeout(2_000) }), { status: 'error', reason: 'http_500' });
  } finally { await failing.close(); }

  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const slow = await fakeSystemOne({ hold: held });
  try {
    assert.deepEqual(await answerPreload(prompt, skills, body, { ...config, base_url: slow.url }, { signal: AbortSignal.timeout(100) }), { status: 'error', reason: 'timed_out' });
  } finally { release(); await slow.close(); }

  const unsure = await fakeSystemOne({ anyFits: 0.5, pick: 'alpha-design' });
  try {
    const outcome = await answerPreload(prompt, skills, body, { ...config, base_url: unsure.url }, { signal: AbortSignal.timeout(2_000) });
    assert.equal(outcome.status, 'no');
  } finally { await unsure.close(); }

  assert.deepEqual(await answerPreload(prompt, skills, body, { ...config, key_file: path.join(path.dirname(key), 'missing.key'), base_url: 'http://127.0.0.1:9' }, { signal: AbortSignal.timeout(500) }), { status: 'error', reason: 'hint_key_unreadable' });
});

test('with preload on, each decision is one ledger row that holds a hash of the prompt and never its text, and with it off there is no ledger', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    await env.hint({ message: prompt });
    await assert.rejects(fs.readFile(path.join(env.gatewayDir, 'preload.jsonl'), 'utf8'), /ENOENT/);
  });
  await withGateway({ answer: sure, preload: true }, async (env) => {
    await env.hint({ message: prompt });
    env.model.setAnswer({ ...sure, anyFits: 0.5 });
    await env.hint({ message: prompt });
    const text = await fs.readFile(path.join(env.gatewayDir, 'preload.jsonl'), 'utf8');
    assert.ok(!text.includes(prompt), 'the prompt text is not in the ledger');
    const rows: Array<Record<string, unknown>> = text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
    assert.deepEqual(rows.map((row) => [row.decision, row.skill, row.why, row.harness === undefined]), [['preload', 'alpha-design', 'preload', false], ['no', null, 'undecided_fit', false]]);
  });
});

test('the ledger records what was returned: a repeat in the same session is a "no" with already_preloaded, not a second preload', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    const first = await env.hint({ message: prompt, run: 'session-1' });
    const second = await env.hint({ message: prompt, run: 'session-1' });
    assert.equal(first.why, 'preload');
    assert.notEqual(second.why, 'preload');
    const rows: Array<Record<string, unknown>> = (await fs.readFile(path.join(env.gatewayDir, 'preload.jsonl'), 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
    assert.deepEqual(rows.map((row) => [row.decision, row.why, row.skill]), [['preload', 'preload', 'alpha-design'], ['no', 'already_preloaded', null]]);
  });
});

test('the flag is the preload.json file: absent is off, wrong is refused, and the CLI sets and removes it like the hint', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    assert.equal(await readPreloadConfig(env.gatewayDir), null);
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'show']).body.reason, 'preload_not_configured');
    const set = cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--key-file', env.keyFile, '--base-url', env.model.url]);
    assert.equal(set.exit, 0, JSON.stringify(set.body));
    assert.doesNotMatch(JSON.stringify(set.body), /ts-test-key/, 'the key is never printed');
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'show']).body.reason, 'preload_configured');
    assert.equal((await env.hint({ message: prompt })).why, 'preload');
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'off']).body.reason, 'preload_removed');
    assert.notEqual((await env.hint({ message: prompt })).why, 'preload');
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'off']).body.reason, 'preload_not_configured');

    await fs.writeFile(path.join(env.gatewayDir, 'preload.json'), '{"provider":"typesafe","key_file":"relative.key"}\n', { mode: 0o600 });
    await assert.rejects(readPreloadConfig(env.gatewayDir), /preload_config_invalid/);
    assert.notEqual((await env.hint({ message: prompt })).why, 'preload', 'a broken file is an error, which falls back, not a preload');
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--key-file', '/does/not/exist']).exit, 1);
  });
});

test('large vault shortlisting is a set-only opt-in and reconfiguration without it restores the default', async () => {
  await withGateway({ answer: sure, preload: false }, async (env) => {
    const base = ['preload', '--gateway-dir', env.gatewayDir, '--action'];
    const set = [...base, 'set', '--key-file', await privateKey()];
    assert.equal(cli([...set, '--shortlist']).exit, 0);
    assert.equal(cli([...base, 'show']).body.preload.shortlist, true);
    for (const action of ['show', 'off']) assert.notEqual(cli([...base, action, '--shortlist']).exit, 0);
    assert.equal(cli([...set]).exit, 0);
    assert.equal(cli([...base, 'show']).body.preload.shortlist, undefined);
  });
});

test('compact preload keeps descriptions in state, delivers the skill and rolls back through the CLI', async () => {
  await withGateway({ answer: sure, preload: true }, async env => {
    const set = ['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--key-file', env.keyFile, '--base-url', env.model.url];
    assert.equal(cli([...set, '--compact']).exit, 0);
    assert.equal((await readPreloadConfig(env.gatewayDir))?.compact, true);
    const reply = await env.hint({ message: prompt, run: 'compact' }, 'openclaw');
    assert.equal(reply.why, 'preload');
    assert.ok(reply.text.endsWith(alphaBody));
    assert.equal(env.model.seen.length, 1);
    const { state, questions } = env.model.seen[0]!.body;
    assert.equal(state.skills['alpha-design'].not_for, 'backend work.');
    assert.equal(questions.pick_a.criteria['alpha-design'], 'alpha-design');
    assert.deepEqual(Object.keys(questions.pick_b.criteria), ['beta-security','alpha-design']);
    assert.equal(cli(set).exit, 0);
    assert.equal((await readPreloadConfig(env.gatewayDir))?.compact, undefined);
    await env.hint({ message: prompt, run: 'original' }, 'openclaw');
    assert.deepEqual(env.model.seen[1]!.body.questions.pick_a.criteria['alpha-design'], state.skills['alpha-design']);
  });
});

test('Codex keeps dense multibyte instructions out of the hook preview', async () => {
  await withGateway({ answer: sure, preload: true, before: ({ vault }) => writeVault(vault, { alphaBody: '🐝'.repeat(1800) }) }, async env => {
    assert.equal(cli(['preload', '--gateway-dir', env.gatewayDir, '--action', 'set', '--codex', '--key-file', env.keyFile, '--base-url', env.model.url]).exit, 0);
    const answer = await env.hint({ message: prompt, preload: 'auto', session_id: 'dense' }, 'codex');
    assert.equal(answer.why, 'preload_reference');
    assert.doesNotMatch(answer.text, /🐝/);
    assert.deepEqual(await env.activations(0), []);
  });
});

test('generated clients distinguish delegates and context signals without granting a new scope', async () => {
  const { spawn } = await import('node:child_process');
  const { codexPromptHook, claudePluginFiles } = await import('../src/gateway/router-skill.js');
  for (const host of ['codex', 'claude'] as const) await withGateway({ answer: sure, preload: true }, async env => {
    const config = path.join(env.gatewayDir, 'preload.json');
    await fs.writeFile(config, JSON.stringify({ ...JSON.parse(await fs.readFile(config, 'utf8')), codex: true }));
    const tokenFile = path.join(env.gatewayDir, host + '.dummy');
    const script = path.join(env.gatewayDir, host + '.mjs');
    await fs.writeFile(tokenFile, env.tokens[host], { mode: 0o600 });
    const hook = { tokenFile, url: 'http://127.0.0.1:' + env.port + '/mcp', nodePath: process.execPath };
    await fs.writeFile(script, host === 'codex' ? codexPromptHook('theangry-skills', hook, script).script
      : claudePluginFiles({ mcpName: 'theangry-skills', serveCommand: 'unused' }, hook).find(file => file.path === 'hooks/hint.mjs')!.content);
    async function receive(extra: Record<string, string>) {
      const proc = spawn(process.execPath, [script]);
      let out = '';
      proc.stdout.on('data', data => { out += data; });
      proc.stdin.end(JSON.stringify({ prompt, session_id: 'session', ...extra }));
      assert.equal(await new Promise(resolve => proc.on('close', resolve)), 0);
      return out.includes('ALPHA-BODY-CANARY');
    }
    assert.equal(await receive({}), true);
    assert.equal(await receive({}), false);
    assert.equal(await receive({ agent_id: 'worker' }), true);
    assert.equal(await receive({ agent_id: 'worker' }), false);
    assert.equal(await receive({ context_id: 'compacted' }), true);
    assert.equal(await receive({ delegate_id: 'child' }), true);
    assert.equal(await receive({}), false);
  });
});

test('a suggestion alone cannot veto an OpenClaw selection or confirm delivery', async () => {
  await withGateway({ answer: sure, preload: true }, async env => {
    const request = { message: prompt, preload: 'only', selection_only: true, session_id: 'ask', seen: { hinted: ['alpha-design'], loaded: [] } };
    const reply = await env.hint(request, 'openclaw');
    assert.equal(reply.why, 'preload');
    assert.match(reply.handle, /^v:[a-f0-9]{24}$/);
    assert.deepEqual(await env.activations(0), []);
  });
});

test('a short procedure can lead the client to the real companion file without preloading it', async () => {
  await withGateway({ answer: sure, preload: true }, async env => {
    const reply = await env.hint({ message: prompt });
    assert.ok(reply.text.endsWith(alphaBody));
    assert.doesNotMatch(reply.text, /guide for alpha|no search or load needed/);
    const handle = reply.text.match(/v:[0-9a-f]{24}/)?.[0];
    assert.ok(handle);
    const load = (await env.call('tools/call', { name: 'load', arguments: { handle } })).json.result.structuredContent;
    const resource = load.resources.find((file: { path: string }) => file.path === 'refs/guide.md');
    const read = (await env.call('tools/call', { name: 'read_resource', arguments: { handle: resource.handle } })).json.result.structuredContent;
    assert.equal(read.content, 'guide for alpha-design');
  });
});

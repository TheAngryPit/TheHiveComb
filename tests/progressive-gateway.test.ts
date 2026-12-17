import assert from 'node:assert/strict';
import test from 'node:test';
import { cli } from './fixtures/gateway.js';
import { alphaBody, prompt, withGateway, writeVault } from './fixtures/preload-env.js';

test('reuse is opt-in and isolated across requests, hosts and rollback', async () => {
  const criterion = 'visual design decisions matter'.padEnd(159, 'x') + '🎨';
  const useWhen = criterion + ' Distinctive ending.';
  await withGateway({ answer: {pick:'alpha-design',p:0.95,anyFits:0.95}, preload:true, before: async ({ vault }) => {
    await writeVault(vault, { alphaDescription: `Polish landing page typography. Use when ${useWhen} Not for backend work.` });
  } }, async env => {
    const set = ['preload','--gateway-dir',env.gatewayDir,'--action','set','--key-file',env.keyFile,'--base-url',env.model.url];
    assert.equal(cli([...set,'--progressive','--portuguese','--reuse']).exit,0);
    const message = 'Revisão do projeto. ' + prompt;
    const ask = (run:string) => env.hint({ message, run, preload:'only' }, 'openclaw');
    assert.equal((await ask('first')).calls,1);
    assert.equal(env.model.seen[0]!.body.state.request,message);
    const progressive = env.model.seen[0]!.body.questions;
    assert.equal(progressive.pick_a.criteria['alpha-design'], criterion);
    assert.equal(progressive.pick_b.criteria['alpha-design'], criterion);
    assert.equal(env.model.seen[0]!.body.state.skills['alpha-design'].use_when, useWhen);
    assert.equal(progressive.pick_a.criteria['beta-security'], 'beta-security');
    const repeat = await ask('next');
    assert.equal(repeat.calls,0);
    assert.ok(repeat.text.endsWith(alphaBody));
    assert.equal((await ask('next')).reason,'no_preload');
    assert.equal(env.model.seen.length,1);
    await env.hint({message,run:'different'},'claude');
    await env.hint({message:message+' Cancela.',run:'correction'},'openclaw');
    assert.equal(env.model.seen.length,3);
    assert.equal(cli([...set,'--compact']).exit,0);
    assert.equal((await ask('rollback')).calls,1);
    assert.equal(env.model.seen.length,4);
    assert.equal(env.model.seen[3]!.body.questions.pick_a.criteria['alpha-design'], 'alpha-design');
    assert.equal(env.model.seen[3]!.body.questions.pick_b.criteria['alpha-design'], 'alpha-design');
  });
});

test('editing instructions prevents reuse of an old decision', async () => {
  const { appendFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  await withGateway({ answer: {pick:'alpha-design',p:0.95,anyFits:0.95}, preload:true }, async env => {
    assert.equal(cli(['preload','--gateway-dir',env.gatewayDir,'--action','set','--key-file',env.keyFile,'--base-url',env.model.url,'--reuse']).exit,0);
    const ask = (run:string) => env.hint({ message:prompt, run, preload:'only' }, 'openclaw');
    assert.equal((await ask('first')).calls,1);
    await appendFile(join(env.vault,'alpha-design','SKILL.md'),'New instructions');
    let fresh = await ask('second');
    if (fresh.reason === 'skill_changed') fresh = await ask('retry');
    assert.equal(fresh.calls,1);
    assert.ok(fresh.text.endsWith('New instructions'));
  });
});

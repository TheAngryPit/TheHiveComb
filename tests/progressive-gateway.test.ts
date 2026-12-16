import assert from 'node:assert/strict';
import test from 'node:test';
import { cli } from './fixtures/gateway.js';
import { alphaBody, prompt, withGateway } from './fixtures/preload-env.js';

test('reuse is opt-in and isolated across requests, hosts and rollback', async () => {
  await withGateway({ answer: {pick:'alpha-design',p:0.95,anyFits:0.95}, preload:true }, async env => {
    const set = ['preload','--gateway-dir',env.gatewayDir,'--action','set','--key-file',env.keyFile,'--base-url',env.model.url];
    assert.equal(cli([...set,'--progressive','--portuguese','--reuse']).exit,0);
    const message = 'Revisão do projeto. ' + prompt;
    const ask = (run:string) => env.hint({ message, run, preload:'only' }, 'openclaw');
    assert.equal((await ask('first')).calls,1);
    assert.equal(env.model.seen[0]!.body.state.request,message);
    assert.equal(env.model.seen[0]!.body.questions.pick_a.criteria['alpha-design'],'alpha-design');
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

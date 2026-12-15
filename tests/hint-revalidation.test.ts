import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { writeScope } from '../src/gateway/scope.js';
import { cli } from './fixtures/gateway.js';
import { alphaBody, prompt, withGateway } from './fixtures/preload-env.js';

for (const preload of [true,false]) for (const change of ['revoke','restrict','unchanged']) {
  test(`revalidate pending hint with preload=${preload} after ${change}`, async () => {
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    await withGateway({preload,answer:{pick:'alpha-design',p:0.95,anyFits:0.95,hold}}, async env => {
      const pending = env.call('theangryskills/hint',{message:prompt,run:'race'});
      try {
        for (let i=0; i<100 && !env.model.seen.length; i++) await pause(10);
        assert.ok(env.model.seen.length);
        if (change === 'revoke') {
          assert.equal(cli(['revoke','--gateway-dir',env.gatewayDir,'--harness-id',env.ids.claude]).exit,0);
        } else if (change === 'restrict') {
          await writeScope(env.gatewayDir,env.ids.claude,{folders:new Set(['beta-security']),categories:new Set()});
        }
      } finally { release(); }
      const reply = await pending;
      if (change === 'unchanged') {
        assert.equal(reply.status,200);
        assert.equal(reply.json.result.skill,'alpha-design');
      } else {
        assert.equal(reply.status,401);
        assert.ok(!JSON.stringify(reply.json).includes(alphaBody));
        assert.deepEqual(await env.activations(0),[]);
      }
    });
  });
}

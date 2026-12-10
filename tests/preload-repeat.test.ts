import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { prompt, withGateway } from './fixtures/preload-env.js';
import type { Answering } from './fixtures/system-one.js';

const sure: Answering = { pick: 'alpha-design', p: 0.95, anyFits: 0.95 };

test('two sure prompts in one session preload once, and the second turn gets the ordinary hint', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    const first = await env.hint({ message: prompt, run: 'session-1' });
    assert.equal(first.why, 'preload');
    await env.activations(1);
    const second = await env.hint({ message: prompt, run: 'session-1' });
    assert.equal(second.status, 'ok');
    assert.notEqual(second.why, 'preload');
    assert.doesNotMatch(String(second.text), /ALPHA-BODY-CANARY/, 'the skill text is not added again');
    assert.equal((await env.activations(1)).length, 1, 'no second preload receipt');
  });
});

test('the same prompt in another session preloads', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    await env.hint({ message: prompt, run: 'session-1' });
    await env.activations(1);
    const other = await env.hint({ message: prompt, run: 'session-2' });
    assert.equal(other.why, 'preload');
    const rows = await env.activations(2);
    assert.deepEqual(rows.map((row) => row.run_id), ['session-1', 'session-2']);
  });
});

test('a new revision of the skill preloads again in the same session', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    await env.hint({ message: prompt, run: 'session-1' });
    await env.activations(1);
    await fs.writeFile(path.join(env.vault, 'alpha-design', 'refs', 'guide.md'), 'a changed guide');
    const again = await env.hint({ message: prompt, run: 'session-1' });
    assert.equal(again.why, 'preload');
    const rows = await env.activations(2);
    assert.notEqual(rows[0]!.skill_revision, rows[1]!.skill_revision);
  });
});

test('a preload-only ask for an already preloaded skill is answered no_preload', async () => {
  await withGateway({ answer: sure, preload: true }, async (env) => {
    await env.hint({ message: prompt, run: 'session-1' }, 'openclaw');
    await env.activations(1);
    const again = await env.hint({ message: prompt, run: 'session-1', preload: 'only' }, 'openclaw');
    assert.equal(again.status, 'unavailable');
    assert.equal(again.reason, 'no_preload');
  });
});

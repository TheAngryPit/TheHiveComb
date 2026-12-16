import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OwnerVault } from '../../dist/src/vault/skills.js';
import { loadSuite, shippedSuiteDir } from '../../dist/src/bench/suite.js';
import { buildPreloadRequest, decidePreload } from '../../dist/src/gateway/preload.js';
import { buildRequest } from '../jev-router/variants.mjs';

const read = file => readFile(new URL('../jev-router/runs/' + file, import.meta.url), 'utf8');
for (const split of ['dev', 'test']) {
  test('Jev v4 ' + split + ': preserve original request and replay recorded decision summaries offline', async () => {
    const dir = shippedSuiteDir('v2');
    const tasks = (await loadSuite(dir)).tasks.filter(t => t.split === split);
    const vault = new OwnerVault(join(dir, 'skills'));
    await vault.refresh();
    const skills = vault.hintLibrary();
    const allowed = new Set(skills.map(s => s.name));
    assert.equal(allowed.size, 80);
    const first = JSON.parse(await read('v4.' + split + '.first-payload.json'));
    const rows = (await read('v4.' + split + '.jsonl')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(rows.map(r => r.id).sort(), tasks.map(t => t.id).sort());
    let right = 0, quiet = 0;
    for (const task of tasks) {
      const row = rows.find(r => r.id === task.id);
      assert.equal(row.model, 'jev-1.14.0');
      assert.equal(row.jev_calls, 1);
      assert.equal(row.jev_questions, 3);
      assert.equal(row.target, task.target);
      const payload = buildPreloadRequest(task.prompt, skills);
      const original = buildRequest(task, skills, {style:'structured'});
      assert.equal(JSON.stringify(payload), JSON.stringify(original), task.id);
      if (first.task === task.id) assert.equal(JSON.stringify(payload), JSON.stringify(first.payload));
      const {raw_pick, p_pick, p_fit} = row.signals;
      assert.ok(allowed.has(raw_pick));
      const pick = { probabilities: { [raw_pick]: p_pick } };
      const decision = decidePreload({pick_a:pick, pick_b:pick, any_fits:{probabilityTrue:p_fit}}, allowed);
      assert.equal(decision.skill, row.chosen, task.id);
      assert.equal(decision.why, row.why, task.id);
      if (task.target === null) quiet += Number(decision.skill === null);
      else right += Number(decision.skill === task.target);
    }
    assert.ok(tasks.some(t => t.id === first.task));
    assert.deepEqual({right, quiet}, split === 'test' ? {right:60,quiet:21} : {right:29,quiet:11});
  });
}

test('Jev v4: replay both independent orderings from the public V2 repeat', async () => {
  const dir = shippedSuiteDir('v2');
  const vault = new OwnerVault(join(dir, 'skills'));
  await vault.refresh();
  const allowed = new Set(vault.hintLibrary().map(s => s.name));
  const rows = (await read('v4.test.repeat-20261215.responses.jsonl')).trim().split('\n').map(line => JSON.parse(line));
  const tasks = (await loadSuite(dir)).tasks.filter(t => t.split === 'test');
  assert.deepEqual(rows.map(r => r.id).sort(), tasks.map(t => t.id).sort());
  for (const {id, model, a, b, fit} of rows) {
    assert.equal(model, 'jev-1.14.0');
    for (const map of [a, b]) assert.deepEqual(new Set(Object.keys(map)), allowed);
    const result = decidePreload({
      pick_a: {probabilities: a}, pick_b: {probabilities: b}, any_fits: {probabilityTrue: fit},
    }, allowed);
    assert.equal(result.skill, tasks.find(t => t.id === id).target, id);
  }
});

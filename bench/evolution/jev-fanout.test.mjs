import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fanout, historyIndex } from '../jev-router/fanout.mjs';
import { loadLibrary, loadSuite, bm25Index } from '../jev-router/lib.mjs';
import { buildPreloadRequest } from '../../dist/src/gateway/preload.js';

const { dir, tasks } = loadSuite('test');
const { skills } = await loadLibrary(dir);
const rows = readFileSync(new URL('../jev-router/runs/v4.test.repeat-20261215.responses.jsonl', import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));

test('one evaluation with bounded speculative checks and recorded v4 answers', async () => {
  const history = historyIndex();
  let calls = 0;
  for (const task of tasks) {
    const { a, b, fit, model } = rows.find(row => row.id === task.id);
    const jev = { async evaluate({ state, questions }) {
      calls++;
      const base = buildPreloadRequest(task.prompt, skills);
      assert.deepEqual(state, base.state);
      for (const key of Object.keys(base.questions)) assert.deepEqual(questions[key], base.questions[key]);
      assert.ok(Object.keys(questions).length <= 6);
      return { status: 'ok', result: { model, answers: {
        pick_a: { probabilities: a }, pick_b: { probabilities: b }, any_fits: { probabilityTrue: fit },
      } } };
    } };
    const result = await fanout({ task, skills, history, jev });
    assert.equal(result.chosen, task.target);
    assert.equal(result.shadow.agreement, false);
  }
  assert.equal(calls, 81);
});

test('history stays local and cannot override abstention or nominate excluded skills', async () => {
  const task = tasks[0];
  const history = bm25Index([skills[0].name, 'inaccessible'].map((pick,i)=>({name:String(i),full:task.prompt+' private-example',pick})));
  for (const fit of [0,1]) {
    const pick = { probabilities: { [skills[0].name]: 1 } };
    const yes = { probabilityTrue: 1 };
    const jev = { async evaluate(request) {
      assert.doesNotMatch(JSON.stringify(request), /private-example|inaccessible/);
      assert.equal(Object.keys(request.questions).length, 5);
      return {status:'ok', result:{answers:{pick_a:pick,pick_b:pick,any_fits:{probabilityTrue:fit},perform:yes,candidate_0:yes}}};
    } };
    const result = await fanout({task,skills,history,jev});
    assert.equal(result.shadow.agreement,Boolean(fit));
    assert.equal(result.chosen,fit ? skills[0].name : null);
  }
});

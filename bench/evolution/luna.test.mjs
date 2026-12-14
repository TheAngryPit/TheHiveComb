import test from 'node:test';
import assert from 'node:assert/strict';
import { score, schedule } from './luna.mjs';
import { cases } from '../outcomes/v3/cases.mjs';

test('rotates all four conditions for every task', () => {
  const rows = schedule(cases);
  assert.equal(rows.length, 40);
  for (const task of cases) assert.equal(new Set(rows.filter(r => r.task === task).map(r => r.arm)).size, 4);
  assert.equal(new Set(rows.filter((_, i) => i % 4 === 0).map(r => r.arm)).size, 4);
});

test('grades the final answer independently of delivery, errors and usage', () => {
  const task = { expected: { result: 3 } };
  const skills = [{ name: 'total', body: 'Sum each column.' }];
  const item = item => JSON.stringify({ type: 'item.completed', item });
  const reply = text => item({ type: 'agent_message', text });
  const done = JSON.stringify({ type: 'turn.completed', usage: {input_tokens: 40, cached_input_tokens: 15, output_tokens: 10} });
  const read = item({ type: 'command_execution', command: 'cat SKILL.md', aggregated_output: skills[0].body });
  const check = (...lines) => score(lines.join('\n'), task, skills);
  const good = reply('{"result":3}');
  assert.equal(check(good).status, 'infrastructure');
  assert.equal(check(reply('oops'), done).status, 'invalid_json');
  assert.deepEqual(check(good, done), { status: 'passed', loaded: [], calls: 0, tokens: 50 });
  assert.deepEqual(check(read, reply('{"result":4}'), done), { status: 'mismatch', loaded: ['total'], calls: 1, tokens: 50 });
});

import { summarize } from './results.mjs';

test('discloses missing and failed trials and compares only matched tasks', () => {
  const base = {task: cases[0].id, model: 'gpt-6-luna', status: 'passed', arm: 'comb', calls: 2, loaded: [], tokens: null, ms: 10};
  const rows = [base, {...base,arm:'native', status:'mismatch'}, {...base,task:cases[1].id,status:'infrastructure'}];
  const result = summarize(rows).find(r => r.arm === 'comb');
  assert.equal(result.gains, 1);
  assert.equal(result.pairedWithNative, 1);
  assert.equal(result.missing, 8);
  assert.equal(result.infrastructure, 1);
  assert.equal(result.tokens, null);
  assert.throws(() => summarize([...rows,base]), /duplicate/);
  assert.throws(() => summarize([{...base,model:'other'}]), /invalid/);
});

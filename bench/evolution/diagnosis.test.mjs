import test from 'node:test';
import assert from 'node:assert/strict';
import { replay, retrieval } from './diagnosis.mjs';
import { loadSuite, shippedSuiteDir } from '../../dist/src/bench/suite.js';

test('same requests distinguish search coverage from a single unsolicited suggestion', async () => {
  const suite = await loadSuite(shippedSuiteDir('v2'));
  const tasks = suite.tasks.filter(t => t.split === 'test');
  const result = replay(tasks, suite.skills);
  assert.deepEqual(result, {
    correct: 9, wrong: 3, missed: 48, falseHints: 2, quiet: 19,
    reasons: { prompt: 2, close: 31, weak: 9, negative: 5, short: 1 },
  });
  const search = await retrieval(tasks, 'v2');
  assert.equal(search.positives, result.correct + result.wrong + result.missed);
  assert.equal(search.negatives, result.falseHints + result.quiet);
  assert.ok(search.topFive >= search.first && search.topFive <= search.positives);
});

test('missing targets and invalid suggestions cannot silently inflate abstentions', () => {
  const tasks = [{ prompt: 'example', target: 'expected' }];
  assert.throws(() => replay(tasks, []), /Missing target/);
  assert.throws(() => replay(tasks, [{ name: 'expected' }], () => ({ name: 'unknown' })), /Unknown selection/);
});

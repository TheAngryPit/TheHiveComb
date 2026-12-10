import assert from 'node:assert/strict';
import test from 'node:test';
import { blendUse, maxSearchBoost } from '../src/vault/usage-rank.js';

test('use never makes a non-match a match, and never changes a match it has no use for', () => {
  assert.equal(blendUse(0, 1000), 0);
  assert.equal(blendUse(2.5, 0), 2.5);
  assert.equal(blendUse(2.5, -4), 2.5);
  assert.equal(blendUse(2.5, Number.NaN), 2.5);
});

test('use raises a score by less than the bound however large it grows, and more use never lowers it', () => {
  let last = 5;
  for (const use of [0.1, 1, 3, 10, 100, 1e6, 1e12]) {
    const blended = blendUse(5, use);
    assert.ok(blended >= last, `${use}`);
    assert.ok(blended <= 5 * (1 + maxSearchBoost), `${use}`);
    last = blended;
  }
  assert.ok(blendUse(5, 3) - 5 > 0.07 * 5 && blendUse(5, 3) - 5 < 0.08 * 5, 'about three loads earn half the bound');
});

test('only matches within the bound of each other can change places', () => {
  const heavy = 1e9;
  assert.ok(blendUse(1, heavy) > 1.0, 'a heavily used match beats an unused equal one');
  assert.ok(blendUse(1, heavy) > blendUse(1.1, 0), 'and an unused one 10% better');
  assert.ok(blendUse(1, heavy) < blendUse(1.2, 0), 'but not one 20% better');
  assert.ok(blendUse(1, heavy) < blendUse(1.2, 1), 'not even a lightly used one');
});

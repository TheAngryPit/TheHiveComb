import assert from 'node:assert/strict';
import test from 'node:test';
import { library, scale, aboveTie } from './scale.mjs';

test('variants share descriptions, with unique names and no bodies', () => {
  const rows = library([{name:'alpha',description:'one',body:'private'}], 300);
  assert.equal(new Set(rows.map(r => r.name)).size, 300);
  assert.ok(rows.every(r => r.full === 'one' && !('body' in r)));
});

test('only visible targets count, and the shortlist never exceeds the selection limit', async () => {
  const rows = await scale();
  assert.equal(rows[0].eligible < 60, true);
  for (const row of rows) {
    assert.ok(row.peakCandidates <= 200);
    assert.equal(row.negatives, 21);
    if (row.size >= 100) assert.equal(row.eligible, 60);
    if (row.size <= 200) assert.equal(row.eligible, row.retained);
  }
});

test('shadow drops the full tied tail without selecting arbitrary variants', () => {
  const tied = library([{name:'alpha',description:'apricot'}], 300);
  const best = {name:'perfect',full:'apricot orchard'};
  assert.deepEqual(aboveTie('apricot orchard', [...tied, best]), [best]);
  assert.deepEqual(aboveTie('apricot', [...tied, best]), []);
});

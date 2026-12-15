import assert from 'node:assert/strict';
import test from 'node:test';
import { library, scale, aboveTie, strongerEvidenceTie } from './scale.mjs';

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
    if (row.size >= 100 && row.size < 5000) assert.equal(row.eligible, 60);
    if (row.size <= 200) assert.equal(row.eligible, row.retained);
  }
});

test('shadow drops the full tied tail without selecting arbitrary variants', () => {
  const tied = library([{name:'alpha',description:'apricot'}], 300);
  const best = {name:'perfect',full:'apricot orchard'};
  assert.deepEqual(aboveTie('apricot orchard', [...tied, best]), [best]);
  assert.deepEqual(aboveTie('apricot', [...tied, best]), []);
});

test('stronger tie evidence reduces negative exposure while retaining relevant targets', () => {
  const rows = library([{name:'alpha',description:'apricot'}], 300);
  const supported = {name:'fruit-orchard',full:'apricot orchard fruit trees'};
  const weak = {name:'fruit-skill',full:'apricot fruit'};
  assert.deepEqual(aboveTie('apricot orchard fruit', [...rows, supported, weak]), [supported, weak]);
  assert.deepEqual(strongerEvidenceTie('apricot orchard fruit', [...rows, supported, weak]), [supported]);
  assert.deepEqual(strongerEvidenceTie('apricot', [...rows, supported, weak]), []);
});

test('the scale report includes Hive-sized libraries and declares large-sample denominators', async () => {
  const rows = await scale();
  const hive = rows.find(row => row.size === 353);
  const large = rows.find(row => row.size === 5000);
  assert.equal(hive.sampledTasks, 81);
  assert.equal(hive.exactNameSampled, 353);
  assert.equal(large.sampledTasks, 81);
  assert.equal(large.sampledTasks, large.sampledEligible + large.sampledNegatives);
  assert.equal(large.sampledEligible, 60);
  assert.equal(large.sampledNegatives, 21);
  assert.equal(large.exactNameSampled, 128);
  for (const row of rows.filter(row => row.size >= 300)) {
    assert.ok(row.strongerRetained <= row.shadowRetained);
    assert.ok(row.strongerNegativesWithCandidates <= row.shadowNegativesWithCandidates);
  }
});

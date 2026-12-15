import assert from 'node:assert/strict';
import test from 'node:test';
import { creation, experiment } from './transfer.mjs';

async function fixture(version, lane, parcel, arm) {
  const match = version.body.match(new RegExp(lane + ' use ([a-f0-9]+)'));
  return { arm, output: match[1] + '-' + parcel };
}

test('repeated stale outputs lead to a reversible edit with manual parity', async () => {
  const report = await experiment(fixture);
  assert.equal(report.action, 'revise');
  assert.equal(report.restored, true);
  assert.deepEqual(report.results.filter(r => r.correct).map(r => r.arm).sort(),
    ['assisted','assisted','assisted','manual','manual','manual','unchanged']);
  assert.ok(report.results.every(r => !('output' in r)));
});

test('unrelated failures cannot teach an edit', async () => {
  const result = await experiment(async () => ({ output: 'unknown' }));
  assert.equal(result.action, 'none');
  assert.equal(result.results.filter(row => row.corrected).length, 0);
});

test('creation survives new inputs, suppresses duplicate drafts and rolls back', async () => {
  const report = await creation(fixture);
  assert.equal(report.duplicates, 0);
  assert.equal(report.restored, true);
  assert.deepEqual(report.results.map(row => row.correct), [true, true]);
});

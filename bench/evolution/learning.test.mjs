import assert from 'node:assert/strict';
import test from 'node:test';
import { simulate } from './learning.mjs';

test('30-day learning simulation is deterministic, uses dev-seeded history and keeps task prompts out of seed generation', async () => {
  const first = await simulate();
  const second = await simulate();
  assert.deepEqual(first, second);
  assert.equal(first.schema, 'thehivecomb.learning-simulation.v1');
  assert.deepEqual(first.snapshots.map(snapshot => snapshot.day), [0, 7, 14, 21, 30]);
  assert.equal(first.holdoutTasks, 81);
  assert.ok(first.devTrainingTargets > 0);
  assert.ok(first.historyRows > 0);
  for (const snapshot of first.snapshots) {
    assert.deepEqual(snapshot.noHistory, first.snapshots[0].noHistory);
    assert.equal(snapshot.noHistory.targetTasks + snapshot.noHistory.noSkillTasks, first.holdoutTasks);
    assert.ok(snapshot.noHistory.targetTop1 <= snapshot.noHistory.targetTop5);
    assert.ok(snapshot.devHistory.targetTop1 <= snapshot.devHistory.targetTop5);
    assert.ok(snapshot.revisionAware.targetTop1 <= snapshot.revisionAware.targetTop5);
    assert.ok(snapshot.devHistory.noSkillWithCandidate <= snapshot.devHistory.noSkillTasks);
  }
  assert.equal(first.snapshots[0].revision, null);
  assert.equal(first.snapshots[2].revision, null);
  assert.ok(first.snapshots[3].revision.priorVersionLoadsIgnored > 0);
  assert.ok(first.snapshots[4].revision.priorVersionLoadsIgnored > 0);
  assert.ok(first.snapshots[4].revision.scoreIncludingOldRevision > first.snapshots[4].revision.scoreCurrentRevisionOnly);
  assert.match(first.limitations[0], /No model/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { RevisionLab } from './revisions.mjs';

const initial = { owner: 'operator', name: 'deploy-service', body: 'Check health before rollout. Roll back on failed health.' };
const improvement = 'Check health before rollout. Verify canary metrics. Roll back on failed health.';
const heldout = [{ before: true, after: true }, { before: false, after: true }];

test('draft requires approval, checks held-out outcomes and supports history-preserving rollback', () => {
  const lab = new RevisionLab([initial]);
  const old = lab.read(initial.name);
  const draft = lab.propose({ name: initial.name, owner: 'operator', body: improvement, expectedHash: old.hash, heldout });
  assert.equal(lab.read(initial.name).body, initial.body);
  assert.throws(() => lab.approve(draft.id, { owner: 'other', expectedHash: old.hash }), /owner_mismatch/);
  const updated = lab.approve(draft.id, { owner: 'operator', expectedHash: old.hash });
  assert.equal(updated.version, 2);
  assert.throws(() => lab.rollback(initial.name, { owner: 'operator', expectedHash: old.hash }), /stale_revision/);
  assert.equal(lab.rollback(initial.name, { owner: 'operator', expectedHash: updated.hash }).hash, old.hash);
  assert.equal(lab.read(initial.name).historyLength, 2);
});

test('held-out regressions and unhelpful drafts are rejected', () => {
  const lab = new RevisionLab([initial]);
  const expectedHash = lab.read(initial.name).hash;
  assert.throws(() => lab.propose({ name: initial.name, owner: 'operator', body: improvement, expectedHash, heldout: [{ before: true, after: false }, { before: false, after: true }] }), /heldout_regression/);
  assert.throws(() => lab.propose({ name: initial.name, owner: 'operator', body: improvement, expectedHash, heldout: [{ before: true, after: true }, { before: true, after: true }] }), /no_heldout_improvement/);
});

test('stale writes, unowned edits, blanks and duplicates are rejected before and after approval', () => {
  const lab = new RevisionLab([initial, { owner: 'operator', name: 'health-check', body: 'Inspect service health.' }]);
  assert.throws(() => lab.propose({ name: ' ', owner: 'operator', body: improvement, heldout }), /invalid_proposal/);
  assert.throws(() => lab.propose({ name: 'new-skill', owner: 'operator', body: '   ', heldout }), /invalid_proposal/);
  assert.throws(() => lab.propose({ name: initial.name, owner: 'operator', body: improvement, expectedHash: 'stale', heldout }), /stale_revision/);
  assert.throws(() => lab.propose({ name: initial.name, owner: 'other', body: improvement, expectedHash: lab.read(initial.name).hash, heldout }), /owner_mismatch/);
  assert.throws(() => lab.propose({ name: 'new-skill', owner: 'operator', body: 'Inspect service health.', heldout }), /duplicate_skill/);
  const first = lab.propose({ name: 'new-one', owner: 'operator', body: improvement, heldout });
  assert.throws(() => lab.propose({ name: 'new-two', owner: 'operator', body: improvement, heldout }), /duplicate_skill/);
  lab.approve(first.id, { owner: 'operator', expectedHash: null });
  assert.throws(() => lab.propose({ name: 'new-two', owner: 'operator', body: improvement, heldout }), /duplicate_skill/);
});

test('a newly created skill can be undone while its approved history remains inspectable through metadata', () => {
  const lab = new RevisionLab();
  const draft = lab.propose({ name: 'new-skill', owner: 'operator', body: improvement, heldout });
  const created = lab.approve(draft.id, { owner: 'operator', expectedHash: null });
  assert.ok(lab.read('new-skill'));
  assert.deepEqual(lab.rollback('new-skill', { owner: 'operator', expectedHash: created.hash }), { name: 'new-skill', hash: null, version: 0, active: false });
  assert.equal(lab.read('new-skill'), null);
  assert.throws(() => lab.rollback('new-skill', { owner: 'operator', expectedHash: created.hash }), /stale_revision/);
});

test('a new branch after rollback returns to its parent, never to the discarded edit', () => {
  const lab = new RevisionLab([initial]);
  const old = lab.read(initial.name);
  for (const body of [improvement, 'Validate the service before and after deployment.']) {
    const draft = lab.propose({ ...initial, body, expectedHash: old.hash, heldout });
    const updated = lab.approve(draft.id, { owner: initial.owner, expectedHash: old.hash });
    assert.equal(lab.rollback(initial.name, { owner: initial.owner, expectedHash: updated.hash }).hash, old.hash);
  }
  assert.equal(lab.read(initial.name).historyLength, 3);
});

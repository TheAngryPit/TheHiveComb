import assert from 'node:assert/strict';
import test from 'node:test';
import { classify, evidence, propose, comparePolicies } from './lifecycle.mjs';

test('distinguishes discovery, execution, missing capability, revision and abstention', () => {
  assert.equal(classify({ runId: '1', harness: 'codex', outcome: 'failed', discovery: 'missed' }), 'discovery');
  assert.equal(classify({ runId: '2', harness: 'codex', outcome: 'failed', skill: 's', revision: 'r1' }), 'execution');
  assert.equal(classify({ runId: '3', harness: 'codex', outcome: 'failed', absenceVerified: true }), 'missing');
  assert.equal(classify({ runId: '4', harness: 'codex', outcome: 'failed', skill: 's', feedback: 'correction', correctionId: 'rule-v2', revision: 'r1', validated: true }), 'revision');
  assert.equal(classify({ outcome: 'succeeded' }), 'abstain');
});

test('deduplicates retries by run and requires authorized validated matching ownership and revision', () => {
  const events = [
    { runId: 'same', harness: 'codex', agent: 'main', skill: 'deploy', revision: 'r1', outcome: 'failed', feedback: 'correction', correctionId: 'rule-v2', validated: true },
    { runId: 'same', harness: 'codex', agent: 'main', skill: 'deploy', revision: 'r1', outcome: 'failed', feedback: 'correction', correctionId: 'rule-v2', validated: true },
    { runId: 'second', harness: 'codex', agent: 'main', skill: 'deploy', revision: 'r1', outcome: 'failed', feedback: 'correction', correctionId: 'rule-v2', validated: true },
  ];
  const inventory = [{ name: 'deploy', harness: 'codex', agent: 'main', revision: 'r1', authorized: true, owned: true, validated: true }];
  assert.equal(evidence(events).length, 1);
  assert.equal(propose(events, inventory).length, 1);
  for (const change of [{ authorized: false }, { owned: false }, { validated: false }, { revision: 'r0' }, { agent: 'other' }, { harness: 'claude' }]) {
    assert.deepEqual(propose(events, [{ ...inventory[0], ...change }]), []);
  }
});

test('frequency-only promotes one-off skill use while gated policy proposes no duplicate and preserves correction', () => {
  const result = comparePolicies();
  assert.ok(result.frequency.some(row => row.skill === 'format-csv'));
  assert.ok(!result.gated.some(row => row.skill === 'format-csv'));
  assert.deepEqual(result.gated.map(row => [row.skill, row.action]), [['deploy-service', 'revise']]);
  assert.equal(result.events, 23);
  assert.deepEqual(result.countsByClassification, { discovery: 3, execution: 0, missing: 4, revision: 2, reuse: 13, capability: 0, abstain: 1 });
  assert.equal(result.classifiedEventCount, 22);
});

test('creation requires repeated authorized, validated, verified skill-less workflows with no equivalent', () => {
  const events = Array.from({ length: 3 }, (_, i) => ({
    runId: 'workflow-' + i, harness: 'claude', agent: 'main', outcome: 'succeeded',
    workflowName: 'rotate-release-keys', validated: true, authorized: true,
    absenceVerified: true, knownEquivalent: false,
  }));
  assert.deepEqual(propose(events, []), [{
    action: 'create', skill: 'rotate-release-keys', revision: null, harness: 'claude', agent: 'main', evidenceRuns: 3,
  }]);
  for (const change of [{ authorized: false }, { absenceVerified: false }, { knownEquivalent: true }, { validated: false }]) {
    assert.deepEqual(propose(events.map(event => ({ ...event, ...change })), []), []);
  }
  assert.deepEqual(propose(events, [{ harness: 'claude', agent: 'main', capabilities: ['rotate-release-keys'] }]), []);
});

test('same run identity remains scoped by harness and agent, and revisions never merge', () => {
  const events = [
    { runId: 'shared', harness: 'codex', agent: 'main', skill: 'deploy', revision: 'r1', outcome: 'failed', feedback: 'correction', correctionId: 'rule-v2', validated: true },
    { runId: 'shared', harness: 'codex', agent: 'worker', skill: 'deploy', revision: 'r1', outcome: 'failed', feedback: 'correction', correctionId: 'rule-v2', validated: true },
    { runId: 'shared', harness: 'claude', agent: 'main', skill: 'deploy', revision: 'r1', outcome: 'failed', feedback: 'correction', correctionId: 'rule-v2', validated: true },
    { runId: 'new', harness: 'codex', agent: 'main', skill: 'deploy', revision: 'r2', outcome: 'failed', feedback: 'correction', correctionId: 'rule-v2', validated: true },
  ];
  assert.equal(evidence(events).length, 4);
  assert.deepEqual(propose(events, [
    { name: 'deploy', harness: 'codex', agent: 'main', revision: 'r1', authorized: true, owned: true, validated: true },
    { name: 'deploy', harness: 'codex', agent: 'main', revision: 'r2', authorized: true, owned: true, validated: true },
   ]).map(row => row.revision), []);
});

test('never combine conflicting corrections, permissions or weak failure signals', () => {
  const skill = { harness: 'codex', revision: 'r1', owned: true, authorized: true, validated: true };
  const entry = { ...skill, name: 'dispatch' };
  const first = { ...skill, skill: 'dispatch', outcome: 'failed', runId: '1', feedback: 'correction', correctionId: 'a' };
  const next = { ...first, runId: '2' };
  assert.deepEqual(propose([first, next, { ...next, runId: '3', correctionId: 'b' }], [entry]), []);
  assert.deepEqual(propose([first, next], [entry, { ...entry, authorized: false }]), []);
  assert.equal(classify({ ...first, discovery: 'denied' }), 'abstain');
  assert.equal(classify({ ...first, skill: undefined }), 'abstain');
});

test('speculative, cancelled and ambiguous inputs cannot count as corrections', () => {
  const record = { runId: '5', harness: 'codex', outcome: 'failed', skill: 's', feedback: 'correction', correctionId: 'rule-v2', revision: 'r1', validated: true };
  for (const extra of [{ phase: 'typing' }, { phase: 'cancelled' }, { discovery: 'ambiguous' }]) {
    assert.deepEqual(evidence([{ ...record, ...extra }]), []);
  }
});

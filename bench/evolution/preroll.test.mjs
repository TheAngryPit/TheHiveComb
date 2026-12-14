import assert from 'node:assert/strict';
import test from 'node:test';
import { composerEvents, runPreroll } from './preroll.mjs';

test('composer simulation includes interim ASR, corrected text, edits, and cancellation', () => {
  const prompt = 'Find the latest shipping report and summarize its status';
  const asr = composerEvents(prompt, 0);
  assert.deepEqual(asr.map(event => event.kind), ['typing', 'asr-interim', 'asr-correction', 'submit']);
  assert.notEqual(asr[1].text, asr[2].text);
  assert.equal(asr[2].text.length, Math.ceil(prompt.length * 0.5));

  const edited = composerEvents(prompt, 1);
  assert.ok(edited.some(event => event.kind === 'composer-edit'));
  assert.ok(edited.some(event => event.kind === 'composer-correction'));
  assert.equal(composerEvents(prompt, 3).at(-1).kind, 'cancel');
});

test('runs local search over held-out v2 requests and reports simulation assumptions separately', async () => {
  const result = await runPreroll();
  assert.equal(result.schema, 'thehivecomb.preroll.simulation.v1');
  assert.equal(result.totals.tasks, 81);
  assert.equal(result.totals.submitted + result.totals.cancelled, result.totals.tasks);
  assert.equal(result.totals.submittedTargetTasks + result.totals.submittedNoTargetTasks, result.totals.submitted);
  assert.ok(result.totals.cancelled > 0);
  assert.ok(result.totals.asrInterimEvents > 0);
  assert.ok(result.totals.asrCorrectionEvents > 0);
  assert.ok(result.totals.composerEditEvents > 0);
  assert.ok(result.totals.composerCorrectionEvents > 0);
  assert.ok(result.totals.partialQueries > result.totals.tasks);
  assert.ok(result.totals.measuredLocalSearchTotalMs >= 0);
  assert.ok(result.totals.simulatedLocalCompositionWindowMs > 0);
  assert.ok(result.totals.simulatedLocalSearchOverlapMs > 0);
  assert.ok(result.totals.simulatedLocalSearchOverlapMs <= result.totals.measuredLocalSearchTotalMs);
  assert.ok(result.totals.stableCandidateUpdates > 0);
  assert.ok(result.totals.changedCandidateUpdates > 0);
  assert.equal(result.safety.partialTextTransmitted, false);
  assert.equal(result.safety.skillsActivated, 0);
  assert.match(result.assumptions.simulatedLocalWork, /No hosted calls are included/);
  assert.equal('simulatedLatencyMs' in result.totals, false);
  assert.equal(result.totals.simulatedTypingCharsPerSecond, 4.5);
  assert.equal(result.rates.finalTop5TargetRecall, result.totals.finalShortlistTargetTop5 / result.totals.submittedTargetTasks);
  assert.equal(result.rates.finalNoTargetCandidateRate, result.totals.finalShortlistOnNoTarget / result.totals.submittedNoTargetTasks);
});

test('rejects invalid simulation inputs', async () => {
  await assert.rejects(runPreroll({ typingCharsPerSecond: 0 }), RangeError);
});

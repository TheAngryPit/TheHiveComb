import assert from 'node:assert/strict';
import test from 'node:test';
import { clue, evaluate } from './clue.mjs';

const skills = [
  { name: 'harbour-code', description: 'Return the harbour verification code for docks', body: 'secret answer only' },
  { name: 'harbour-guide', description: 'Harbour verification advice' },
  { name: 'garden-plan', description: 'Plan vegetable garden paths' },
];

test('clue picks a unique visible match using names and descriptions only', () => {
  assert.equal(clue('Find the harbour verification code for docks', skills), 'harbour-code');
  assert.equal(clue('Use the harbour verification code', [
    { name: 'body-only', description: 'General reference instructions', body: 'harbour verification code' },
  ]), null);
});

test('clue abstains on shortcuts and picker requests anywhere in the prompt', () => {
  for (const prompt of [
    'Please use $harbour-code for this request',
    'Run /harbour-code now',
    'The command is /skill harbour-code, please follow it',
    'Open the native skill picker and choose one',
    'Please select the skills that fit this job',
  ]) assert.equal(clue(prompt, skills), null, prompt);
});

test('clue abstains on English and Portuguese negation', () => {
  const portuguese = [{ name: 'porto', description: 'Código de verificação do porto' }];
  assert.equal(clue('Mostra o código de verificação do porto', portuguese), 'porto');
  for (const prefix of ['Não uses', 'Nunca uses', 'Não mostres']) {
    assert.equal(clue(prefix + ' o código de verificação do porto', portuguese), null);
  }
  const task = 'Return the harbour verification code';
  assert.equal(clue(task, skills), 'harbour-code');
  for (const prompt of ['Do not ' + task, 'Never select ' + task, task + '. Do not use it.', task + '. Never reveal the code.']) {
    assert.equal(clue(prompt, skills), null);
  }
  assert.equal(clue('Return only the harbour verification code using the relevant skill. Do not guess.', skills), 'harbour-code');
  assert.equal(clue('$zzz-harbour-check Return only the harbour verification code using the relevant skill. Do not guess.', [
    { name: 'zzz-harbour-check', description: 'Return the harbour verification code' },
  ]), null);
  assert.equal(clue('Return only the harbour verification code using the relevant skill. Do not guess.', [
    { name: 'zzz-harbour-check', description: 'Return the harbour verification code' },
  ]), 'zzz-harbour-check');
});

test('clue abstains when the evidence is weak, ambiguous, or has invalid names', () => {
  assert.equal(clue('Find harbour verification', skills), null);
  assert.equal(clue('Find the harbour verification code for docks', [
    { name: 'harbour-code', description: 'Find the harbour verification code for docks' },
    { name: 'harbour-other', description: 'Find the harbour verification code for docks' },
  ]), null);
  assert.equal(clue('Find the harbour verification code for docks', [
    { name: '../harbour-code', description: 'Find the harbour verification code for docks' },
  ]), null);
});

test('clue works with a 5000-skill visible catalogue', () => {
  const many = Array.from({ length: 5000 }, (_, i) => ({ name: `unrelated-${i}`, description: `Generic material ${i}` }));
  many[4321] = { name: 'harbour-code', description: 'Find the harbour verification code for docks' };
  assert.equal(clue('Find the harbour verification code for docks', many), 'harbour-code');
});

test('offline V2 report accounts for every eligible positive and negative', async () => {
  const rows = await evaluate();
  assert.equal(rows.at(-1).size, 5000);
  for (const row of rows) {
    assert.equal(row.taskCount, row.positives + row.negatives);
    assert.equal(row.positives, row.correct + row.wrong + row.misses);
    assert.equal(row.negatives, row.negativeHits + row.negativeQuiet);
  }
});

test('order cannot break a tie or disambiguate a duplicated name', () => {
  const request = 'Return the harbour verification code';
  const conflicting = { name: 'HARBOUR-CODE', description: 'Unrelated task' };
  for (const rows of [skills, [...skills].reverse()]) {
    assert.equal(clue(request, rows), 'harbour-code');
    assert.equal(clue(request, [...rows, conflicting]), null);
    assert.equal(clue(request, [...rows, { ...skills[0], name: 'another' }]), null);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { structuredReply } from './index.js';

const request = { delivery_profile: 'haiku', json_only: true };
const message = 'Use the procedure.\n\nFor the internal handoff return only a JSON object with three fields: "ticket" (B-928), "team" (the assigned team), and "step" (the next action). This is a simulation. Do not change external systems.';

test('Haiku has one final response for the user and the requested JSON', () => {
  const result = structuredReply('Authorized procedure.', request, message);
  assert.match(result, /JSON object is the entire final answer to the user/);
  assert.match(result, /satisfies all requested answers/);
  assert.match(result, /no text before or after/i);
  assert.equal(structuredReply(result, request, message), result);
});

test('prose and other profiles keep their existing instructions', () => {
  const body = 'Authorized procedure.';
  assert.equal(structuredReply(body, { ...request, json_only: false }, message), body);
  assert.equal(structuredReply(body, { delivery_profile: 'gemma', json_only: true }, message), body);
  const luna = structuredReply(body, { delivery_profile: 'luna', json_only: true }, message);
  assert.match(luna, /"ticket":"B-928"/);
  assert.doesNotMatch(luna, /entire final answer to the user/);
});

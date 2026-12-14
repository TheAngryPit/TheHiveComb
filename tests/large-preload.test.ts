import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { answerPreload, buildPreloadRequest, decidePreload, readPreloadConfig, shortlistPreloadSkills, writePreloadConfig, type PreloadSkill } from '../src/gateway/preload.js';
import { privateKey } from './fixtures/system-one.js';

const message = 'Format this as an amber card please';
const amber: PreloadSkill = { name: 'amber-card', full: 'Format information as an amber card. Use when the operator asks for a visual card.' };
const distractors: PreloadSkill[] = Array.from({ length: 310 }, (_, index) => ({
  name: `garden-receipts-${index}`,
  full: `Retrieve receipts for garden visits ${index}.`,
}));
const largeLibrary = [amber, ...distractors];

test('an explicitly opted-in 311-skill library sends only the deterministic metadata shortlist in one request', async () => {
  const key = await privateKey();
  const seen: Array<ReturnType<typeof buildPreloadRequest>> = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    const request = JSON.parse(String(init?.body));
    seen.push(request);
    const choice = (qid: string) => {
      const names = Object.keys(request.questions[qid].criteria);
      return { type: 'choice', choice: amber.name, probabilities: Object.fromEntries(names.map((name: string) => [name, name === amber.name ? 0.95 : 0.05 / Math.max(1, names.length - 1)])) };
    };
    return new Response(JSON.stringify({ model: 'jev-latest', answers: {
      pick_a: choice('pick_a'), pick_b: choice('pick_b'), any_fits: { type: 'noul', noul: 0.95 },
    } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const loaded: string[] = [];
  const outcome = await answerPreload(message, largeLibrary, (name) => { loaded.push(name); return `body:${name}`; }, {
    provider: 'typesafe', model: 'jev-latest', key_file: key, shortlist: true,
  }, { signal: AbortSignal.timeout(2_000), fetchImpl });

  assert.equal(outcome.status, 'preload');
  assert.equal(outcome.skill, amber.name);
  assert.deepEqual(loaded, [amber.name]);
  assert.equal(seen.length, 1, 'shortlisting does not add a model call');
  assert.deepEqual(Object.keys(seen[0]!.state.skills), [amber.name]);
  assert.deepEqual(Object.keys(seen[0]!.questions.pick_b.criteria), [amber.name]);
});

test('an oversized library without the new explicit opt-in keeps the previous no-disclosure behavior', async () => {
  const outcome = await answerPreload(message, largeLibrary, () => { assert.fail('no skill body should be read'); }, {
    provider: 'typesafe', model: 'jev-latest', key_file: '/missing/key',
  }, { signal: AbortSignal.timeout(500), fetchImpl: async () => { assert.fail('no request should be sent'); } });
  assert.deepEqual(outcome, { status: 'no', why: 'too_many_skills', p_fit: null, p_pick: null });
});

test('a prompt with no visible-metadata match returns no shortlist without a request', async () => {
  const noFitMessage = 'Explain why the moon changes shape';
  const outcome = await answerPreload(noFitMessage, largeLibrary, () => { assert.fail('no skill body should be read'); }, {
    provider: 'typesafe', model: 'jev-latest', key_file: '/missing/key', shortlist: true,
  }, { signal: AbortSignal.timeout(500), fetchImpl: async () => { assert.fail('no request should be sent'); } });
  assert.deepEqual(outcome, { status: 'no', why: 'no_shortlist_match', p_fit: null, p_pick: null });
});

test('a tie at the 200-skill cutoff is rejected before contacting the router', async () => {
  const tied = Array.from({ length: 201 }, (_, index) => ({ name: `card-${index}`, full: 'Format an amber card.' }));
  assert.deepEqual(shortlistPreloadSkills(message, tied), { skills: [], why: 'ambiguous_shortlist' });
  const outcome = await answerPreload(message, tied, () => null, {
    provider: 'typesafe', model: 'jev-latest', key_file: '/missing/key', shortlist: true,
  }, { signal: AbortSignal.timeout(500), fetchImpl: async () => { assert.fail('ambiguous candidates must not be sent'); } });
  assert.deepEqual(outcome, { status: 'no', why: 'ambiguous_shortlist', p_fit: null, p_pick: null });
});

test('the router answer is restricted to the choices it was given', () => {
  const answers = {
    pick_a: { probabilities: { 'amber-card': 0.1, 'not-in-shortlist': 0.99 } },
    pick_b: { probabilities: { 'amber-card': 0.1, 'not-in-shortlist': 0.99 } },
    any_fits: { probabilityTrue: 0.95 },
  };
  assert.deepEqual(decidePreload(answers, new Set(['amber-card'])), {
    skill: null, why: 'incomplete_answer', p_fit: 0.95, p_pick: 0.99,
  });
});

test('a provider response that ranks a skill outside the shortlist is rejected without loading either skill', async () => {
  const key = await privateKey();
  const invalidAnswerFetch: typeof fetch = async () => new Response(JSON.stringify({ model: 'jev-latest', answers: {
    pick_a: { type: 'choice', choice: 'not-in-shortlist', probabilities: { 'amber-card': 0.1, 'not-in-shortlist': 0.99 } },
    pick_b: { type: 'choice', choice: 'not-in-shortlist', probabilities: { 'amber-card': 0.1, 'not-in-shortlist': 0.99 } },
    any_fits: { type: 'noul', noul: 0.95 },
  } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const loaded: string[] = [];
  const outcome = await answerPreload(message, largeLibrary, (name) => { loaded.push(name); return `body:${name}`; }, {
    provider: 'typesafe', model: 'jev-latest', key_file: key, shortlist: true,
  }, { signal: AbortSignal.timeout(2_000), fetchImpl: invalidAnswerFetch });
  assert.deepEqual(outcome, { status: 'no', why: 'incomplete_answer', p_fit: 0.95, p_pick: 0.99 });
  assert.deepEqual(loaded, []);
});

test('a stopwords-only prompt cannot trigger external disclosure', () => {
  assert.deepEqual(shortlistPreloadSkills('the user wants to use this skill', largeLibrary), { skills: [], why: 'no_shortlist_match' });
});

test('a library within the limit keeps its original order and sends every visible skill unchanged', async () => {
  const small = [amber, { name: 'blue-note', full: 'Write a concise blue note.' }];
  const shortlist = shortlistPreloadSkills(message, small);
  assert.equal(shortlist.why, null);
  assert.deepEqual(shortlist.skills, small);
  const request = buildPreloadRequest(message, small);
  assert.deepEqual(Object.keys(request.state.skills), ['amber-card', 'blue-note']);
  assert.deepEqual(Object.keys(request.questions.pick_b.criteria), ['blue-note', 'amber-card']);
});

test('the config persists shortlist only when explicitly enabled', async () => {
  const key = await privateKey();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preload-shortlist-'));
  const without = await writePreloadConfig(dir, { keyFile: key });
  assert.equal(without.shortlist, undefined);
  assert.deepEqual(await readPreloadConfig(dir), without);
  const withShortlist = await writePreloadConfig(dir, { keyFile: key, shortlist: true });
  assert.equal(withShortlist.shortlist, true);
  assert.deepEqual(await readPreloadConfig(dir), withShortlist);
});

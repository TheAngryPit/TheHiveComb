import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { engine } from '../src/native/engine.js';
import { decidePreload, shortlistPreloadSkills } from '../src/gateway/preload.js';

test('decision replays pinned baseline gates, out-of-scope votes and stable ties', () => {
  const cases: Array<[Record<string, unknown>, string[] | undefined, unknown]> = [
    [{ pick_a: { probabilities: { a: .8, b: .2 } }, pick_b: { probabilities: { a: .6, b: .4 } }, any_fits: { probabilityTrue: .7 } }, ['a', 'b'], { p_fit: .7, p_pick: .7, skill: 'a', why: 'preload' }],
    [{ pick_a: { probabilities: { a: .5, b: .5 } }, pick_b: { probabilities: { a: .5, b: .5 } }, any_fits: { probabilityTrue: .2999 } }, undefined, { p_fit: .3, p_pick: .5, skill: null, why: 'no_fit' }],
    [{ pick_a: { probabilities: { outside: .9, a: .1 } }, pick_b: { probabilities: { outside: .9, a: .1 } }, any_fits: { probabilityTrue: .9 } }, ['a'], { p_fit: .9, p_pick: .9, skill: null, why: 'incomplete_answer' }],
    [{ pick_a: { probabilities: { a: .7 } }, pick_b: { probabilities: { a: .7 } } }, ['a'], { p_fit: null, p_pick: .7, skill: null, why: 'incomplete_answer' }],
    [{ pick_a: { probabilities: { z: .8, a: .8 } }, pick_b: { probabilities: { z: .8, a: .8 } }, any_fits: { probabilityTrue: .8 } }, undefined, { p_fit: .8, p_pick: .8, skill: 'z', why: 'preload' }],
  ];
  for (const [answers, allowed, expected] of cases) assert.deepEqual(decidePreload(answers, allowed && new Set(allowed)), expected);
});

test('shortlist fails closed on a boundary tie', () => {
  const skills = Array.from({ length: 201 }, (_, i) => ({ name: `skill${i}`, full: 'alpha' }));
  assert.equal(shortlistPreloadSkills('alpha', skills).why, 'ambiguous_shortlist');
  assert.equal(shortlistPreloadSkills('unmatched', skills).why, 'no_shortlist_match');
  skills[0]!.full = 'alpha beta';
  const picked = shortlistPreloadSkills('alpha beta', skills);
  assert.equal(picked.why, 'ambiguous_shortlist');
  assert.deepEqual(picked.skills, []);
});

test('reuse rejection requires a complete bounded vote in both orders', () => {
  const base = { fit: .299, a: [['a', .8], ['b', .2]], b: [['a', .7], ['b', .3]], candidates: ['a', 'b'] };
  assert.equal(engine<boolean>('rejection', base), true);
  assert.equal(engine<boolean>('rejection', { ...base, fit: .3 }), false);
  assert.equal(engine<boolean>('rejection', { ...base, b: [['a', .7]] }), false);
  assert.equal(engine<boolean>('rejection', { ...base, b: [['a', .7], ['b', 1.1]] }), false);
  assert.equal(engine<boolean>('rejection', { ...base, b: [['a', .7], ['outside', .3]] }), false);
  assert.equal(engine<boolean>('rejection', { ...base, b: [['a', .7], ['b', .3], ['outside', null]] }), false);
});

test('malformed, non-finite and out-of-range probabilities fail closed', () => {
  const answers = (vote: unknown, fit: unknown = .9) => ({ pick_a: { probabilities: { a: vote } }, pick_b: { probabilities: { a: .9 } }, any_fits: { probabilityTrue: fit } });
  for (const invalid of [NaN, Infinity, -Infinity, -0.01, 1.01, null, undefined, '0.9']) {
    assert.equal(decidePreload(answers(invalid), new Set(['a'])).why, 'incomplete_answer');
  }
  for (const invalid of [NaN, Infinity, -Infinity, -0.01, 1.01]) {
    assert.equal(decidePreload(answers(.9, invalid), new Set(['a'])).why, 'incomplete_answer');
  }
  assert.equal(decidePreload(answers(1, 0), new Set(['a'])).why, 'no_fit');
  assert.equal(decidePreload(answers(1, 1), new Set(['a'])).why, 'preload');
  assert.equal(decidePreload(answers(.5, .3), new Set(['a'])).why, 'undecided_fit');
  assert.equal(decidePreload(answers(.5, .7), new Set(['a'])).why, 'preload');
});

test('prototype names are ordinary candidate names and absent votes cannot win', () => {
  for (const name of ['__proto__', 'constructor', 'toString']) {
    const probabilities = Object.fromEntries([[name, .8]]);
    const answers = { pick_a: { probabilities }, pick_b: { probabilities }, any_fits: { probabilityTrue: .8 } };
    assert.equal(decidePreload(answers, new Set([name])).skill, name);
    const absent = { pick_a: { probabilities: {} }, pick_b: { probabilities: {} }, any_fits: { probabilityTrue: .8 } };
    assert.equal(decidePreload(absent, new Set([name])).why, 'incomplete_answer');
  }
});

test('an oversized body never returns a partial instruction', async () => {
  const { preloadText } = await import('../src/gateway/preload.js');
  assert.equal(preloadText('alpha', 'a'.repeat(7999) + '🐝extra', null), null);
});

test('cache preserves the exact expiry timestamp and isolates routing instances', async () => {
  const { PreloadRouting } = await import('../src/gateway/preload.js');
  let now = 0.125;
  const routing = new PreloadRouting(() => now);
  const decision = { skill: null, why: 'no_fit' as const, p_fit: 0.1, p_pick: 0 };
  routing.put('match', decision, 'test', 60000);
  assert.deepEqual(routing.get('match'), { decision, model: 'test', rejected: false, until: 60000.125 });
  routing.put('complete', decision, 'test', 60000, true);
  assert.equal(routing.get('complete')?.rejected, true);
  assert.equal(new PreloadRouting(() => now).get('match'), undefined);
  now += 60000;
  assert.equal(routing.get('match'), undefined);
});

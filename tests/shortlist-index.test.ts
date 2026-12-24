import assert from 'node:assert/strict';
import test from 'node:test';
import { shortlistPreloadSkills } from '../src/gateway/preload.js';
import { ShortlistIndex } from '../src/gateway/shortlist-index.js';

const library = Array.from({length: 311}, (_, i) => ({
  name: 'processo-' + i,
  full: i < 200 ? 'Revisão revisão anúncio café ' + i : 'database backup ' + i,
}));

test('indexed queries preserve rank, cutoff, language and current object identity', () => {
  const index = new ShortlistIndex();
  for (const message of ['revisão ANÚNCIO revisão', 'cafe\u0301', 'processo', 'backup 303', 'unknown', 'the user', 'anúncio backup café']) {
    const current = library.map(s => ({ ...s }));
    const expected = shortlistPreloadSkills(message, current);
    const actual = shortlistPreloadSkills(message, current, index);
    assert.deepEqual(actual, expected);
    actual.skills.forEach((s, i) => assert.equal(s, expected.skills[i]));
  }
});

test('a large view cannot leave a partial index when its memory budget runs out', () => {
  const index = new ShortlistIndex();
  const oversized = [...library, { name: 'tail', full: Array.from({ length: 9000 }, (_, i) => 'word' + i).join(' ') + ' ' + 'exclusive' }];
  assert.equal(index.lookup(['exclusive'], oversized), null);
  assert.deepEqual(shortlistPreloadSkills('exclusive', oversized, index).skills, [oversized.at(-1)]);
});

test('a repeated query reuses only the postings for distinct matching terms', () => {
  const index = new ShortlistIndex();
  const hits = index.lookup(['backup'], library)!;
  assert.equal(hits.length, 1);
  assert.equal(hits[0].length, 111);
  assert.equal(index.lookup(['backup','none'], library.map(s => ({...s})))![0], hits[0]);
});

test('same-sized replacement views cannot inherit ranks or old vocabulary', () => {
  const index = new ShortlistIndex();
  const revised = library.map(s => ({ ...s })).reverse();
  revised[0].full = 'entregas';
  const query = 'entregas revisão';
  for (const skills of [library, revised, library, revised.slice(1)]) {
    assert.deepEqual(shortlistPreloadSkills(query, skills, index), shortlistPreloadSkills(query, skills));
  }
});

test('retired views release their postings and a late request cannot refill them', () => {
  const index = new ShortlistIndex();
  assert.ok(index.lookup(['backup'], library));
  index.dispose();
  assert.equal(index.lookup(['backup'], library), null);
  assert.equal(index.lookup(['backup'], library.slice(1)), null);
  assert.deepEqual(shortlistPreloadSkills('backup', library, index), shortlistPreloadSkills('backup', library));
});

test('indexed Rust ranking matches the complete metadata route across changing catalogs', () => {
  const index = new ShortlistIndex();
  let seed = 41;
  const next = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % n;
  };
  const labels = ['anúncio', 'café', 'review', 'leitfaden', '東京', 'the', 'a', 'word', 'post'];
  const phrase = () => Array.from({length: 1 + next(8)}, () => labels[next(labels.length)]).join(' ');
  for (let turn = 0; turn < 12; turn++) {
    const skills = Array.from({length: 201 + next(150)}, (_, i) => ({ name: 'task-' + i, full: phrase() }));
    for (let q = 0; q < 8; q++) {
      const message = phrase();
      assert.deepEqual(shortlistPreloadSkills(message, skills, index), shortlistPreloadSkills(message, skills));
    }
  }
});

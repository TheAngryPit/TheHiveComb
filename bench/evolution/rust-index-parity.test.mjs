import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BranchIndex as Base } from '../jev-router/branches.mjs';
import { BranchIndex as Candidate } from '../../dist/src/gateway/progressive.js';
import { loadLibrary, loadSuite } from '../jev-router/lib.mjs';

function equalRanks(actual, expected) {
  for (const key of ['direct', 'expanded', 'branches']) {
    assert.deepEqual(actual[key].map(row => row[0]), expected[key].map(row => row[0]), key);
    actual[key].forEach((row, i) => assert.ok(Math.abs(row[1] - expected[key][i][1]) < 1e-12, `${key} score ${row[0]}`));
  }
}

test('Rust ranking preserves V2, incremental updates and slice semantics', async () => {
  const { dir, tasks } = loadSuite('test', 'v2');
  const { vault, skills } = await loadLibrary(dir);
  assert.equal(skills.length, 80);
  const categories = new Map(vault.all().map(s => [s.name, s.category.category]));
  const visible = skills.map(s => ({ ...s, category: categories.get(s.name) }));
  const base = new Base(), candidate = new Candidate();
  assert.equal(candidate.sync(visible), base.sync(visible));
  for (const task of tasks) for (const n of [3, 0, -1, 1.8, Infinity, NaN]) equalRanks(candidate.rank(task.prompt, n), base.rank(task.prompt, n));
  const edited = { ...visible[0], full: 'fresh unusual security token Use when auditing systems Not for cleanup' };
  assert.equal(candidate.update(edited), base.update(edited));
  assert.equal(candidate.remove(visible[1].name), base.remove(visible[1].name));
  equalRanks(candidate.rank('fresh security token'), base.rank('fresh security token'));
  assert.throws(() => candidate.sync([edited, edited]), /Ambiguous/);
});

test('evicted indexes rehydrate without mixing state', () => {
  const indexes = Array.from({length: 34}, (_, i) => {
    const index = new Candidate();
    index.update({name:`unique-${i}`, full:`word${i} release notes`, category:'writing'});
    return index;
  });
  for (const [i, index] of indexes.entries()) assert.equal(index.rank('release').direct[0][0], `unique-${i}`);
  for (const [i, index] of indexes.entries()) assert.equal(index.rank('release').direct[0][0], `unique-${i}`);
});

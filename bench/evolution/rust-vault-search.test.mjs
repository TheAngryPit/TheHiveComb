import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OwnerVault } from '../../dist/src/vault/skills.js';
import { loadSuite } from '../jev-router/lib.mjs';

test('vault search preserves baseline ranking and dynamic scope', async () => {
  const { dir } = loadSuite('test', 'v2');
  const vault = new OwnerVault(`${dir}/skills`);
  await vault.refresh(true);
  assert.equal(vault.count(), 80);
  const all = vault.search('review security', 5);
  assert.deepEqual(all.candidates.map(({name, score}) => [name, score]), [
    ['review-security-diff', 41.88], ['respond-to-review-comments', 18.64],
    ['review-pull-request', 18.64], ['review-test-quality', 15.98], ['triage-dependency-vulnerability', 3.32],
  ]);
  const allow = skill => skill.name !== 'review-security-diff';
  assert.ok(vault.search('review security', 20, allow).candidates.every(candidate => allow(candidate)));
  assert.equal(vault.search('review security', 20, () => false).candidates.length, 0);
  assert.equal(vault.search('review security', 20).candidates[0].name, 'review-security-diff');
  assert.equal(vault.search('review security', 0).remaining, vault.search('review security', 100).candidates.length);
  const usage = new Map([['review-pull-request', 100]]);
  assert.ok(vault.search('review security', 10, undefined, usage).candidates.find(c => c.name === 'review-pull-request').score > 18.64);
  const infinite = new Map(vault.all().map((skill, i) => [skill.folder, i % 4 === 0 ? Infinity : 1]));
  assert.ok(vault.search('review security', 100, undefined, infinite).candidates.some(candidate => Number.isNaN(candidate.score)));
  await vault.refresh(true);
  assert.deepEqual(vault.search('review security', 5), all);
});

test('vault search cache eviction restores each vault and its visibility', async () => {
  const { dir } = loadSuite('test', 'v2');
  const vaults = Array.from({length: 17}, () => new OwnerVault(`${dir}/skills`));
  for (const vault of vaults) await vault.refresh(true);
  for (const vault of vaults) assert.equal(vault.search('review security', 1).candidates[0].name, 'review-security-diff');
  assert.deepEqual(vaults[0].search('review security', 20, () => false).candidates, []);
  assert.equal(vaults[0].search('review security', 1).candidates[0].name, 'review-security-diff');
});

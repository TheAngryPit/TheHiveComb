import assert from 'node:assert/strict';
import { join } from 'node:path';
import { loadSuite, shippedSuiteDir } from '../../dist/src/bench/suite.js';
import { OwnerVault } from '../../dist/src/vault/skills.js';
import { rankSkills } from '../../dist/src/vault/advisor.js';

for (const version of ['v1','v2']) {
  const dir = shippedSuiteDir(version);
  const suite = await loadSuite(dir);
  const vault = new OwnerVault(join(dir, 'skills'));
  await vault.refresh();
  const skills = vault.all().filter(s => s.modelInvocable);
  const names = new Set(skills.map(s => s.name));
  assert.equal(names.size, suite.skills.length);
  const tasks = suite.tasks.filter(t => t.split === 'test');
  const positives = tasks.filter(t => t.target !== null);
  const negatives = tasks.length - positives.length;
  const methods = {
    current: q => vault.search(q, 5).candidates.map(s => s.name),
    advisor: q => rankSkills(q, skills).slice(0, 5).map(s => s.name),
  };
  const observations = {};
  for (let i = 0; i < 5; i++) {
    for (const [method, search] of Object.entries(methods)) {
      const first = [], topFive = [], negativeCandidates = [];
      for (const { id, prompt, target } of tasks) {
        const hits = search(prompt);
        assert.ok(hits.length <= 5 && hits.every(n => names.has(n)));
        if (target === null) {
          if (hits.length) negativeCandidates.push(id);
        } else {
          assert.ok(names.has(target));
          if (hits[0] === target) first.push(id);
          if (hits.includes(target)) topFive.push(id);
        }
      }
      const result = { first, topFive, negativeCandidates };
      if (i) assert.deepEqual(result, observations[method]);
      observations[method] = result;
    }
  }
  const { current, advisor } = observations;
  const counts = r => ({ first:r.first.length, topFive:r.topFive.length, negativeCandidates:r.negativeCandidates.length });
  console.log(JSON.stringify({version, repeats:5, positives:positives.length, negatives, current:counts(current), advisor:counts(advisor),
    lost:current.topFive.filter(id => !advisor.topFive.includes(id)), gained:advisor.topFive.filter(id => !current.topFive.includes(id))}));
}

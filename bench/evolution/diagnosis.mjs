import { pathToFileURL } from 'node:url';
import { loadSuite, shippedSuiteDir } from '../../dist/src/bench/suite.js';
import { join } from 'node:path';
import { OwnerVault } from '../../dist/src/vault/skills.js';
import { explainClue } from './clue.mjs';

export function replay(tasks, skills, choose = explainClue) {
  const counts = { correct: 0, wrong: 0, missed: 0, falseHints: 0, quiet: 0, reasons: {} };
  const names = new Set(skills.map(s => s.name));
  for (const { prompt, target } of tasks) {
    if (target !== null && !names.has(target)) throw new Error('Missing target');
    const { name, reason } = choose(prompt, skills);
    if (name !== null && !names.has(name)) throw new Error('Unknown selection');
    if (target === null) counts[name === null ? 'quiet' : 'falseHints']++;
    else if (name === null) {
      counts.missed++;
      counts.reasons[reason] = (counts.reasons[reason] ?? 0) + 1;
    } else counts[name === target ? 'correct' : 'wrong']++;
  }
  return counts;
}

export async function retrieval(tasks, suite) {
  const vault = new OwnerVault(join(shippedSuiteDir(suite), 'skills'));
  await vault.refresh();
  const names = new Set(vault.all().map(s => s.name));
  const result = { positives: 0, first: 0, topFive: 0, negatives: 0, negativeCandidates: 0 };
  for (const { prompt, target } of tasks) {
    const { candidates } = vault.search(prompt, 5);
    if (target === null) {
      result.negatives++;
      if (candidates.length) result.negativeCandidates++;
      continue;
    }
    if (!names.has(target)) throw new Error('Missing target');
    result.positives++;
    if (candidates[0]?.name === target) result.first++;
    if (candidates.some(s => s.name === target)) result.topFive++;
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const v1 = await loadSuite(shippedSuiteDir('v1'));
  const v2 = await loadSuite(shippedSuiteDir('v2'));
  const test = suite => suite.tasks.filter(t => t.split === 'test');
  const stripped = v2.skills.map(s => ({ ...s, description: s.description.split(/\bNot for\b/i)[0] }));
  console.log({
    searchV1: await retrieval(test(v1), 'v1'),
    searchWithTwins: await retrieval(test(v1), 'v2'),
    searchV2: await retrieval(test(v2), 'v2'),
    original: replay(test(v1), v1.skills),
    sameRequestsWithTwins: replay(test(v1), v2.skills),
    harderRequests: replay(test(v2), v2.skills),
    withoutExclusions: replay(test(v2), stripped),
  });
}

import { pathToFileURL } from 'node:url';
import { shortlistPreloadSkills } from '../../dist/src/gateway/preload.js';
import { words } from '../../dist/src/vault/skills.js';
import { loadSuite, shippedSuiteDir } from '../../dist/src/bench/suite.js';

export function library(skills, size) {
  const sources = [...skills].sort((a,b) => a.name.localeCompare(b.name));
  return Array.from({ length: size }, (_, i) => {
    const source = sources[i % sources.length];
    const name = i < sources.length ? source.name : source.name + '-variant-' + i;
    return { name, full: source.description };
  });
}

export function aboveTie(prompt, skills) {
  const tokens = new Set(words(prompt));
  const rows = skills.map(skill => {
    const terms = new Set(words(skill.name + ' ' + skill.full));
    return { skill, score: [...tokens].filter(token => terms.has(token)).length };
  }).sort((a,b) => b.score - a.score);
  const cutoff = rows[200]?.score ?? 0;
  return rows.filter(r => r.score > cutoff).map(r => r.skill);
}

export async function scale() {
  const suite = await loadSuite(shippedSuiteDir('v2'));
  const tasks = suite.tasks.filter(t => t.split === 'test');
  return [10, 100, 200, 201, 300, 1000].map(size => {
    const skills = library(suite.skills, size);
    const names = new Set(skills.map(s => s.name));
    const stats = { size, eligible: 0, retained: 0, negatives: 0, negativesWithCandidates: 0,
      shadowRetained: 0, shadowNegativesWithCandidates: 0, cutoffTies: 0, empty: 0, peakCandidates: 0, exactNameLexicalRetained: 0 };
    for (const { prompt, target } of tasks) {
      if (target !== null && !names.has(target)) continue;
      const result = shortlistPreloadSkills(prompt, skills);
      const shadow = result.why === 'ambiguous_shortlist' ? aboveTie(prompt, skills) : result.skills;
      if (target === null && shadow.length) stats.shadowNegativesWithCandidates++;
      if (target && shadow.some(s => s.name === target)) stats.shadowRetained++;
      stats.peakCandidates = Math.max(stats.peakCandidates, result.skills.length);
      if (result.why === 'ambiguous_shortlist') stats.cutoffTies++;
      if (result.why === 'no_shortlist_match') stats.empty++;
      if (target === null) {
        stats.negatives++;
        if (result.skills.length) stats.negativesWithCandidates++;
      } else {
        stats.eligible++;
        if (result.skills.some(s => s.name === target)) stats.retained++;
      }
    }
    for (const skill of skills) {
      if (shortlistPreloadSkills('$' + skill.name, skills).skills.includes(skill)) stats.exactNameLexicalRetained++;
    }
    return stats;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(await scale()));

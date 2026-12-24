import { pathToFileURL } from 'node:url';
import { shortlistPreloadSkills } from '../../dist/src/gateway/preload.js';
import { ShortlistIndex } from '../../dist/src/gateway/shortlist-index.js';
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

export function strongerEvidenceTie(prompt, skills) {
  const tokens = new Set(words(prompt));
  return aboveTie(prompt, skills).filter(skill => {
    const metadata = new Set(words(skill.name + ' ' + skill.full));
    let matches = 0;
    for (const token of tokens) if (metadata.has(token) && ++matches >= 3) return true;
    return false;
  });
}

function evenlySample(rows, limit) {
  if (rows.length <= limit) return rows;
  return Array.from({ length: limit }, (_, i) => rows[Math.floor(i * (rows.length - 1) / (limit - 1))]);
}

export async function scale() {
  const suite = await loadSuite(shippedSuiteDir('v2'));
  const tasks = suite.tasks.filter(t => t.split === 'test');
  return [10, 100, 200, 201, 300, 353, 1000, 5000].map(size => {
    const skills = library(suite.skills, size);
    const index = new ShortlistIndex();
    const names = new Set(skills.map(s => s.name));
    const eligibleTasks = tasks.filter(({ target }) => target === null || names.has(target));
    const measuredTasks = eligibleTasks;
    const stats = { size, eligible: 0, retained: 0, negatives: 0, negativesWithCandidates: 0,
      shadowRetained: 0, shadowNegativesWithCandidates: 0, strongerRetained: 0, strongerNegativesWithCandidates: 0,
      sampledTasks: measuredTasks.length, sampledEligible: measuredTasks.filter(task => task.target !== null).length,
      sampledNegatives: measuredTasks.filter(task => task.target === null).length,
      cutoffTies: 0, empty: 0, peakCandidates: 0, exactNameLexicalRetained: 0,
      exactNameSampled: size >= 5000 ? 128 : size, exactNameTotal: size };
    for (const { prompt, target } of measuredTasks) {
      const result = shortlistPreloadSkills(prompt, skills, index);
      const shadow = result.why === 'ambiguous_shortlist' ? aboveTie(prompt, skills) : result.skills;
      const stronger = result.why === 'ambiguous_shortlist' ? strongerEvidenceTie(prompt, skills) : result.skills;
      if (target === null && shadow.length) stats.shadowNegativesWithCandidates++;
      if (target && shadow.some(s => s.name === target)) stats.shadowRetained++;
      if (target === null && stronger.length) stats.strongerNegativesWithCandidates++;
      if (target && stronger.some(s => s.name === target)) stats.strongerRetained++;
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
    for (const skill of evenlySample(skills, stats.exactNameSampled)) {
      if (shortlistPreloadSkills('$' + skill.name, skills, index).skills.includes(skill)) stats.exactNameLexicalRetained++;
    }
    return stats;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(await scale()));

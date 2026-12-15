import { pathToFileURL } from 'node:url';
import { shortcutName } from '../../dist/src/vault/skill-name.js';
import { words } from '../../dist/src/vault/skills.js';
import { loadSuite, shippedSuiteDir } from '../../dist/src/bench/suite.js';

const negative = /(?:\b(?:no|not|never|cannot|without|não|nao|nunca|jamais|sem)|n['’]t)\b/i;
const withdrawal = /\b(?:use|using|load|invoke|run|select|apply|follow|skill[s]?|us[aer]\w*|carreg\w*|escolh\w*|aplic\w*)\b/i;
const selection = /(?:^|[\s([{])(?:\/skill\s+|[$/])[a-z0-9][a-z0-9._-]*/i;
const picker = /\b(?:picker|pick\s+(?:the\s+)?skills?|choose\s+(?:the\s+)?skills?|select\s+(?:the\s+)?skills?|skills?\s+(?:menu|list))\b/i;

export function clue(prompt, skills) {
  return explainClue(prompt, skills).name;
}

export function explainClue(prompt, skills) {
  if (typeof prompt !== 'string' || !prompt.trim() || selection.test(prompt) || picker.test(prompt)) return { name: null, reason: 'prompt' };
  if (!Array.isArray(skills) || skills.length === 0) return { name: null, reason: 'empty' };
  if (skills.some(skill => !skill || typeof skill.name !== 'string' || shortcutName('$' + skill.name) !== skill.name || typeof skill.description !== 'string')) return { name: null, reason: 'invalid' };
  const sentences = prompt.trim().split(/[.!?]+\s+/);
  const excluded = sentences.filter(line => negative.test(line));
  if (negative.test(sentences[0]) || excluded.some(line => withdrawal.test(line))) return { name: null, reason: 'negative' };
  const query = new Set(words(sentences.filter(line => !negative.test(line)).join(' ')));
  if (query.size < 3) return { name: null, reason: 'short' };
  let best = null;
  let nextScore = 0;
  const names = new Set();
  for (const { name, description } of skills) {
    const key = name.toLowerCase();
    if (names.has(key)) return { name: null, reason: 'duplicate' };
    names.add(key);
    const metadata = new Set(words(name + ' ' + description));
    let score = 0;
    for (const term of metadata) if (query.has(term)) score++;
    if (!best || score > best.score) {
      nextScore = best?.score ?? 0;
      best = { name, score, metadata };
    } else {
      nextScore = Math.max(nextScore, score);
    }
  }
  if (!best || best.score < 3) return { name: null, reason: 'weak' };
  if (best.score - nextScore < 2) return { name: null, reason: 'close' };
  if (excluded.some(line => words(line).some(term => best.metadata.has(term)))) return { name: null, reason: 'excluded' };
  return { name: best.name, reason: 'selected' };
}

function library(skills, size) {
  const sources = [...skills].sort((a, b) => a.name.localeCompare(b.name));
  return Array.from({ length: size }, (_, i) => {
    const source = sources[i % sources.length];
    return { name: i < sources.length ? source.name : `${source.name}-variant-${i}`, description: source.description };
  });
}

export async function evaluate() {
  const suite = await loadSuite(shippedSuiteDir('v2'));
  const tasks = suite.tasks.filter(task => task.split === 'test');
  return [suite.skills.length, 353, 1000, 5000].map(size => {
    const skills = library(suite.skills, size);
    const available = new Set(skills.map(skill => skill.name));
    const eligible = tasks.filter(task => task.target === null || available.has(task.target));
    const result = { size, taskCount: eligible.length, positives: eligible.filter(task => task.target !== null).length,
      negatives: eligible.filter(task => task.target === null).length, correct: 0, wrong: 0, misses: 0, negativeHits: 0, negativeQuiet: 0 };
    for (const task of eligible) {
      const selected = clue(task.prompt, skills);
      if (task.target === null) {
        if (selected === null) result.negativeQuiet++;
        else result.negativeHits++;
      } else if (selected === task.target) result.correct++;
      else if (selected === null) result.misses++;
      else result.wrong++;
    }
    return result;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(await evaluate()));

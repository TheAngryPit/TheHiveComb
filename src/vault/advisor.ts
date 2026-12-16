import { promises as fs } from 'node:fs';
import path from 'node:path';
import { OwnerVault, words, searchDescriptionChars } from './skills.js';

import { shortcutName } from './skill-name.js';

type Source = 'native' | 'vault';
type Candidate = { name: string; description: string; sources: Source[] };
type Skill = { name: string; description: string; hash: string; source: Source };

function flags(args: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag !== '--native-root' && flag !== '--vault-root') {
      throw new Error(`Unexpected argument: ${flag}`);
    }
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    if (out.has(flag)) throw new Error(`Duplicate option: ${flag}`);
    out.set(flag, value);
  }
  return out;
}

export function rankSkills<T extends { name: string; description: string }>(query: string, skills: readonly T[]): T[] {
  const shortcut = shortcutName(query.trim());
  if (shortcut) return skills.filter(skill => skill.name === shortcut);
  const normalize = (value: string) => value.replace(/(ing|ed|es|s)$/i, '');
  const queryWords = [...new Set(words(query).map(normalize))];
  const docs = skills.map((skill) => new Set(words(`${skill.name} ${skill.description.split(/\bNot for\b/i)[0]}`).map(normalize)));
  const df = new Map<string, number>();
  for (const doc of docs) for (const word of doc) df.set(word, (df.get(word) ?? 0) + 1);
  const scored = skills.map((skill, i) => {
    const doc = docs[i]!;
    const score = queryWords.reduce((sum, word) => sum + (doc.has(word) ? Math.log((1 + skills.length) / (df.get(word) ?? 1)) : 0), 0) / Math.sqrt(Math.max(doc.size, 1));
    return { skill, score };
  });
  return scored.filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name)).map((entry) => entry.skill);
}

async function collect(root: string, source: Source, audit: boolean, explicit: boolean): Promise<{ skills: Skill[]; brokenLinks: string[] }> {
  await fs.access(root);
  const vault = new OwnerVault(root);
  await vault.refresh(true);
  const skills = vault.all().filter(s => audit || (explicit ? s.userInvocable : s.modelInvocable))
    .map(({ name, description, hash }) => ({ name, description, hash, source }));
  const brokenLinks: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const target = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        const resolved = await fs.realpath(target).catch(() => null);
        if (!resolved) brokenLinks.push(path.relative(root, target));
      } else if (entry.isDirectory()) await walk(target);
    }
  };
  if (audit) await walk(root);
  return { skills, brokenLinks };
}

type Audit = {
  skills: {name: string; source: Source}[];
  collisions: {name: string; sources: Source[]; sameInstructions: boolean}[];
  brokenLinks: {source: Source; path: string}[];
};

export function advisor(mode: 'audit', args: string[]): Promise<Audit>;
export function advisor(mode: 'advise', args: string[]): Promise<{candidates: Candidate[]}>;
export function advisor(mode: 'audit' | 'advise', args: string[]): Promise<Audit | {candidates: Candidate[]}>;
export async function advisor(mode: 'advise' | 'audit', args: string[]) {
  const query = mode === 'advise' ? args[0]?.trim() : '';
  if (mode === 'advise' && (!query || query.startsWith('--'))) throw new Error('Provide a search query');
  const parsed = flags(mode === 'advise' ? args.slice(1) : args);
  if (!parsed.size) throw new Error('Specify --native-root and/or --vault-root');
  const groups = new Map<string, Skill[]>();
  const audit: Audit = {skills: [], collisions: [], brokenLinks: []};
  const sources: Source[] = ['native', 'vault'];
  for (const source of sources) {
    const dir = parsed.get('--' + source + '-root');
    if (!dir) continue;
    const library = await collect(dir, source, mode === 'audit', !!shortcutName(query));
    for (const skill of library.skills) {
      const group = groups.get(skill.name) ?? [];
      group.push(skill);
      groups.set(skill.name, group);
      audit.skills.push({ name: skill.name, source });
    }
    for (const link of library.brokenLinks) audit.brokenLinks.push({ source, path: link });
  }
  const options: Candidate[] = [];
  for (const [name, group] of groups) {
    const revisions = new Map<string, Candidate>();
    for (const {hash, description, source} of group) {
      const candidate = revisions.get(hash) ?? {name, description, sources: new Array<Source>()};
      if (!candidate.sources.includes(source)) candidate.sources.push(source);
      revisions.set(hash, candidate);
    }
    if (group.length > 1) audit.collisions.push({name, sources: group.map(s => s.source), sameInstructions: revisions.size === 1});
    options.push(...revisions.values());
  }
  if (mode === 'audit') return audit;
  return { candidates: rankSkills(query, options).slice(0, 5).map(c => ({...c, description: c.description.slice(0, searchDescriptionChars)})) };
}

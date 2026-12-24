import { words } from "../vault/skills.js";

type Metadata = { name: string; full: string };
type Postings = Map<string, number[]>;

const maxEstimatedBytes = 2 * 1024 * 1024;
const rowOverhead = 96;
const termOverhead = 256;
const positionBytes = 16;

function build(skills: Metadata[]): Postings | null {
  const terms: Postings = new Map();
  let budget = maxEstimatedBytes;
  for (const [i, skill] of skills.entries()) {
    budget -= rowOverhead + 2 * (skill.name.length + skill.full.length);
    if (budget < 0) return null;
    for (const word of new Set(words(skill.name + " " + skill.full))) {
      const row = terms.get(word);
      budget -= positionBytes + (row ? 0 : termOverhead + 2 * word.length);
      if (budget < 0) return null;
      if (row) row.push(i);
      else terms.set(word, [i]);
    }
  }
  return terms;
}

export class ShortlistIndex {
  #snapshot?: { rows: Metadata[]; terms: Postings } | null;

  dispose() {
    this.#snapshot = null;
  }

  #resolve(skills: Metadata[]): Postings | null {
    if (this.#snapshot === null) return null;
    const current = this.#snapshot;
    if (current && current.rows.length === skills.length &&
        skills.every((s, i) => s.name === current.rows[i].name && s.full === current.rows[i].full)) {
      return current.terms;
    }
    const terms = build(skills);
    this.#snapshot = terms ? { terms, rows: structuredClone(skills.map(({ name, full }) => ({ name, full }))) } : null;
    return terms;
  }

  lookup(query: string[], skills: Metadata[]): number[][] | null {
    const terms = this.#resolve(skills);
    if (!terms) return null;
    const matches: number[][] = [];
    for (const word of query) {
      const row = terms.get(word);
      if (row) matches.push(row);
    }
    return matches;
  }
}

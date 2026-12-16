import { categories } from '../../dist/src/vault/categories.js';
import { words } from '../../dist/src/vault/skills.js';
import { structuredDescription } from '../../dist/src/gateway/preload.js';

const terms = text => new Set(words(text.normalize('NFKC')).map(w =>
  w.length > 4 ? w.replace(/(ing|ed|es|s)$/u, '') : w));
const keywords = categories.map(c => [c.id, terms(c.keywords.join(' '))]);
const compare = (a,b) => b[1]-a[1] || (a[0]<b[0] ? -1 : a[0]>b[0] ? 1 : 0);

export class BranchIndex {
  #entries = new Map();
  #postings = new Map();
  #branches = new Map();

  remove(name) {
    const old = this.#entries.get(name);
    if (!old) return false;
    for (const [table, keys] of [[this.#postings,old.tokens],[this.#branches,old.paths]]) {
      for (const key of keys) {
        const set = table.get(key);
        set.delete(name);
        if (!set.size) table.delete(key);
      }
    }
    return this.#entries.delete(name);
  }

  update({name,full,category}) {
    const old = this.#entries.get(name);
    if (old && old.full === full && old.category === category) return false;
    const {does,use_when} = structuredDescription(full);
    const title = terms(name);
    const tokens = terms([name,does,use_when].join(' '));
    const paths = new Set();
    if (category && category !== 'unclassified') paths.add(category);
    for (const [id, keys] of keywords) {
      for (const key of keys) {
        if (tokens.has(key)) {
          paths.add(id);
          paths.add(id+'/'+key);
        }
      }
    }
    this.remove(name);
    this.#entries.set(name,{full,category,title,tokens,paths});
    for (const [table, keys] of [[this.#postings,tokens],[this.#branches,paths]]) {
      for (const key of keys) {
        if (!table.has(key)) table.set(key,new Set());
        table.get(key).add(name);
      }
    }
    return true;
  }

  sync(visible) {
    const names = new Set(visible.map(s=>s.name));
    if (names.size !== visible.length) throw new Error('Ambiguous skill name in view');
    let changes = 0;
    for (const name of this.#entries.keys()) if (!names.has(name)) changes += Number(this.remove(name));
    for (const skill of visible) changes += Number(this.update(skill));
    return changes;
  }

  rank(prompt, branchCount = 3) {
    const scores = new Map();
    const routes = new Map();
    const count = this.#entries.size;
    for (const term of terms(prompt)) {
      const matches = this.#postings.get(term);
      if (!matches) continue;
      const weight = Math.log((count+1)/matches.size);
      for (const name of matches) {
        const row = this.#entries.get(name);
        const score = weight * (row.title.has(term) ? 2 : 1) / Math.sqrt(10+row.tokens.size);
        scores.set(name,(scores.get(name)??0)+score);
      }
    }
    for (const [name,score] of scores) {
      for (const path of this.#entries.get(name).paths) routes.set(path,(routes.get(path)??0)+score);
    }
    const branches = [...routes].map(([path,total])=>[path,total/Math.sqrt(this.#branches.get(path).size)]).sort(compare).slice(0,branchCount);
    const expanded = new Map(scores);
    for (const [path,score] of branches) {
      for (const name of this.#branches.get(path)) expanded.set(name,(expanded.get(name)??0)+score/branches.length);
    }
    return {direct:[...scores].sort(compare),expanded:[...expanded].sort(compare),branches};
  }
}

export function detailSet(index, prompt, limit = 20) {
  const { direct, expanded } = index.rank(prompt);
  const selected = new Set(direct.slice(0, Math.ceil(limit * 0.75)).map(([name]) => name));
  for (const [name] of expanded) {
    if (selected.size >= limit) break;
    selected.add(name);
  }
  return selected;
}

export function progressiveRequest(base, detailed) {
  const skills = Object.fromEntries(Object.entries(base.state.skills).map(([name, description]) => {
    if (detailed.has(name)) return [name, description];
    const { does, not_for } = description;
    const lead = does.split(/:\s|\.\s/u)[0];
    const summary = lead.length >= 24 ? lead : does;
    return [name, not_for ? { does:summary, not_for } : { does:summary }];
  }));
  return { ...base, state:{ ...base.state, skills } };
}

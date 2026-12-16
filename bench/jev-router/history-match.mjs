import { createHash } from 'node:crypto';

// Disposable per-view experiment. Hashed terms are still sensitive.
function terms(text) {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
    .map(word => createHash('sha256').update(word).digest('hex')));
}

export function historyIndex(examples) {
  const rows = examples.map(({prompt,target}) => ({tokens:terms(prompt),target}));
  const counts = new Map();
  for (const {tokens} of rows) {
    for (const token of tokens) counts.set(token,(counts.get(token) ?? 0)+1);
  }
  const weight = token => Math.log((rows.length+1)/(counts.get(token) ?? 0.5));
  const mass = tokens => [...tokens].reduce((sum,t)=>sum+weight(t),0);
  for (const row of rows) row.total = mass(row.tokens);
  return prompt => {
    const query = terms(prompt);
    const total = mass(query);
    const scores = new Map();
    for (const {tokens,target,total:size} of rows) {
      let shared = 0;
      for (const t of query) if (tokens.has(t)) shared += weight(t);
      if (shared) scores.set(target,Math.max(scores.get(target) ?? 0,shared/Math.sqrt(total*size)));
    }
    const [first,second] = [...scores].sort((a,b)=>b[1]-a[1]);
    return first && first[1] > (second?.[1] ?? 0) ? first : [null,0];
  };
}

export function enrich(details, match, visible) {
  const [name,score] = match;
  const result = new Set(details);
  if (name && score >= 0.1 && result.size < 21 && visible.has(name)) result.add(name);
  return result;
}

export function fuse(lists, limit) {
  const scores = new Map();
  for (const list of lists) {
    [...new Set(list)].forEach((name,i)=>scores.set(name,(scores.get(name)??0)+1/(10+i)));
  }
  return new Set([...scores].sort((a,b)=>b[1]-a[1]).slice(0,limit).map(([name])=>name));
}

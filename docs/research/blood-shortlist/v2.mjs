import assert from "node:assert/strict";
import { loadLibrary, loadSuite } from "../../../bench/jev-router/lib.mjs";
import { words } from "../../../dist/src/vault/skills.js";
import { shortlistPreloadSkills } from "../../../dist/src/gateway/preload.js";

const { dir, tasks } = loadSuite("test", "v2");
const { skills } = await loadLibrary(dir);
const rows = skills.flatMap(s => [s, ...[1, 2].map(n => ({ ...s, name: s.name + n }))]);
assert.equal(rows.length, 240);
assert.equal(tasks.length, 81);

const terms = new Map(), posts = [], queries = [], expected = [], outcomes = [];
for (const [i, row] of rows.entries()) {
  for (const word of new Set(words(row.name + " " + row.full))) {
    if (!terms.has(word)) {
      terms.set(word, posts.length);
      posts.push([]);
    }
    posts[terms.get(word)].push(i);
  }
}
for (const { prompt } of tasks) {
  const query = [...new Set(words(prompt))].filter(t => terms.has(t)).map(t => terms.get(t));
  queries.push(query);
  const scores = new Map();
  for (const term of query) {
    for (const id of posts[term]) scores.set(id, (scores.get(id) ?? 0) + 1);
  }
  const ranked = [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a) || a - b);
  const tie = ranked.length > 200 && scores.get(ranked[199]) === scores.get(ranked[200]);
  const ids = tie ? [] : ranked.slice(0, 200);
  const result = shortlistPreloadSkills(prompt, rows);
  assert.deepEqual(result.skills.map(s => rows.indexOf(s)), ids);
  assert.equal(result.why, !ranked.length ? "no_shortlist_match" : tie ? "ambiguous_shortlist" : null);
  outcomes.push(tie ? -2 : !ids.length ? -1 : ids.length);
  expected.push(ids);
}

function emit(name, lists) {
  const offsets = [0];
  for (const list of lists) offsets.push(offsets.at(-1) + list.length);
  console.log(`static const uint64_t ${name}[]={${lists.flat()}}, ${name}o[]={${offsets}};`);
}
emit("p", posts);
emit("q", queries);
emit("e", expected);
console.log(`static const int want[]={${outcomes}};`);
console.log(`#define ROWS ${rows.length}\n#define TASKS ${tasks.length}\n#define QMAX ${Math.max(...queries.map(q => q.length))}`);

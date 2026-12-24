import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSuite, loadLibrary } from '../jev-router/lib.mjs';

if (!process.argv[2]) throw Error('Pass the baseline build directory (dist)');
const { dir, tasks } = loadSuite('test', 'v2');
const { skills, vault } = await loadLibrary(dir);
const categories = new Map(vault.all().map(s => [s.name, s.category.category]));
const rows = skills.map(s => ({ ...s, category: categories.get(s.name) }));
const large = rows.flatMap(row => [row, ...[1, 2].map(n => ({ ...row, name: row.name + n }))]);
const names = new Set(rows.map(s => s.name));
const first = rows[0].name;
const vote = { probabilities: { [first]: 0.9 } };
const answers = { pick_a: vote, pick_b: vote, any_fits: { probabilityTrue: 0.95 } };

async function setup(dist) {
  const load = file => import(pathToFileURL(resolve(dist, 'src', file)).href);
  const { BranchIndex } = await load('gateway/progressive.js');
  const { OwnerVault } = await load('vault/skills.js');
  const { PreloadRouting, decidePreload, shortlistPreloadSkills } = await load('gateway/preload.js');
  const shortlistIndex = existsSync(resolve(dist, 'src/gateway/shortlist-index.js'))
    ? new (await load('gateway/shortlist-index.js')).ShortlistIndex() : undefined;
  const library = new OwnerVault(resolve(dir, 'skills'));
  await library.refresh(true);
  const index = new BranchIndex();
  index.sync(rows);
  const cache = new PreloadRouting(() => 0);
  const decision = decidePreload(answers, names);
  return {
    vote: () => decidePreload(answers, names),
    shortlist: t => shortlistPreloadSkills(t.prompt, large, shortlistIndex).skills.map(s => s.name),
    rank: t => index.rank(t.prompt, 3).expanded.map(([name]) => name),
    search: t => library.search(t.prompt, 10).candidates.map(s => s.name),
    reuse: t => {
      cache.put(t.id, decision, 'test');
      return cache.get(t.id);
    },
  };
}

const baseline = await setup(process.argv[2]);
const candidate = await setup('dist');
for (const stage of Object.keys(baseline)) {
  for (const task of tasks) assert.deepEqual(candidate[stage](task), baseline[stage](task), stage + ' ' + task.id);
  const samples = { baseline: [], candidate: [] };
  for (let i = 0; i < 5; i++) {
    const order = Object.entries({ baseline, candidate });
    if (i % 2) order.reverse();
    for (const [label, engine] of order) {
      const start = performance.now();
      for (const task of tasks) engine[stage](task);
      samples[label].push((performance.now() - start) * 1000 / tasks.length);
    }
  }
  const median = values => values.sort((a, b) => a - b)[2].toFixed(2);
  console.log(stage, tasks.length, 'tasks, median us/op', median(samples.baseline), '=>', median(samples.candidate));
}

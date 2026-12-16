import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { loadSuite, percentile } from './lib.mjs';
import { parity } from './parity.mjs';

const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
const { tasks } = loadSuite('test');
assert.equal(rows.length, 162);
assert.equal(new Set(rows.map(r => r.model)).size, 1);
const targets = new Set(tasks.filter(t => t.target).map(t => t.id));
const stats = values => ({ p50: percentile(values, .5), p95: percentile(values, .95) });
const summary = {};
const arms = process.argv[3] === '--progressive' ? ['compact', 'progressive'] : ['v4', 'compact'];
for (const arm of arms) {
  const cases = rows.filter(r => r.arm === arm);
  const hits = cases.filter(r => targets.has(r.id));
  const result = parity(cases);
  summary[arm] = {
    ...result,
    delivered: hits.filter(r => r.delivered).length,
    quiet: cases.filter(r => !targets.has(r.id) && r.delivered).length,
    bytes: cases.reduce((sum,r) => sum + r.bytes, 0),
    hookMs: stats(hits.map(r => r.hookMs)),
    overheadIncludingSshMs: stats(hits.map(r => r.hookMs - r.ms)),
  };
}
const pairs = tasks.map(({id},i) => {
  const pair = rows.slice(2*i,2*i+2);
  assert.ok(pair.every(r => r.id === id));
  assert.deepEqual(pair.map(r => r.arm), i%2 ? [...arms].reverse() : arms);
  const base = pair.find(r => r.arm === arms[0]);
  const candidate = pair.find(r => r.arm === arms[1]);
  return { id, cloud: base.ms - candidate.ms, hook: base.hookMs - candidate.hookMs };
});
const positives = pairs.filter(p => targets.has(p.id));
summary.saved = {
  cloudMs: stats(pairs.map(p => p.cloud)), hookMs: stats(positives.map(p => p.hook)),
  cloudWins: pairs.filter(p => p.cloud > 0).length,
  hookWins: positives.filter(p => p.hook > 0).length,
  byOrder: [0,1].map(order => stats(pairs.filter((_,i) => i%2 === order).map(p => p.cloud))),
};
console.log(JSON.stringify(summary,null,2));

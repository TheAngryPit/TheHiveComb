import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const [head, ...lines] = readFileSync(new URL('./trials.csv', import.meta.url), 'utf8').trimEnd().split(/\r?\n/)
const keys = head.split(',')
const rows = lines.map(line => {
  const values = line.split(',')
  assert.equal(values.length, keys.length)
  return Object.fromEntries(keys.map((key,i) => [key, /^\d+$/.test(values[i]) ? Number(values[i]) : values[i]]))
})
const arms = ['native', 'executor', 'comb']
const sets = Map.groupBy(rows, r => r.task + '-' + r.repeat)
assert.equal(sets.size, 180)
for (const set of sets.values()) {
  assert.deepEqual(set.map(r => r.arm).sort(), [...arms].sort())
  assert.deepEqual(set.map(r => r.order).sort(), [1,2,3])
  assert.equal(new Set(set.map(r => r.group + '/' + r.excluded_triple)).size, 1)
}
for (const r of rows) {
  assert.equal(r.input + r.output + r.cache_read, r.total)
  assert.equal(r.target_ms !== '', Boolean(r.any_hit))
  if (r.any_hit) assert.equal(r.request + r.after, r.target_ms)
}
const kept = rows.filter(r => !r.excluded_triple)
const sum = (rs,key) => rs.reduce((acc,r) => acc + r[key],0)
const sorted = (rs,key) => rs.map(r => r[key]).sort((a,b) => a-b)
function median(rs,key) {
  const xs = sorted(rs,key)
  return (xs[Math.floor(xs.length/2)] + xs[Math.ceil(xs.length/2)-1])/2
}
const totals = {}
for (const arm of arms) {
  const all = rows.filter(r => r.arm === arm)
  const rs = kept.filter(r => r.arm === arm)
  const eligible = rs.filter(r => r.group === 'eligible')
  const restricted = rs.filter(r => r.group === 'restricted')
  const neutral = rs.filter(r => r.group === 'neutral')
  assert.deepEqual([eligible.length,restricted.length,neutral.length],[73,41,60])
  assert.equal(sum(restricted,'any_hit'),0)
  const hits = eligible.filter(r => r.any_hit)
  const by = ms => hits.filter(r => r.target_ms <= ms).length
  totals[arm] = {
    first: sum(eligible,'first_hit'), by5s: by(5000), by10s: by(10000), by15s: by(15000),
    hits: hits.length, alternative: restricted.filter(r => r.delivered).length,
    quiet: neutral.filter(r => !r.delivered).length, includingExcluded: sum(all,'any_hit'),
    agent: median(rs,'agent_ms'), wall: median(rs,'wall_ms'),
    input: sum(rs,'input'), output: sum(rs,'output'), cache: sum(rs,'cache_read'), total: sum(rs,'total')
  }
  for (const [mode, group] of Map.groupBy(hits,r => r.preload_hit ? 'preload' : 'read')) {
    const p95 = sorted(group,'target_ms')[Math.ceil(group.length * .95)-1]
    console.log(arm, mode, {n:group.length, request:median(group,'request'), after:median(group,'after'),
      delivery:median(group,'target_ms'), p95:group.length > 1 ? p95 : null})
  }
}
console.table(totals)
const paired = [...sets.values()].filter(set => !set[0].excluded_triple &&
  set.filter(r => r.arm !== 'executor' && r.any_hit).length === 2)
const times = arm => paired.map(set => set.find(r => r.arm === arm))
const native = times('native')
const comb = times('comb')
const uncached = r => r.input + r.output
console.log({paired:paired.length, combFirst:comb.filter((r,i) => r.target_ms < native[i].target_ms).length,
  nativeMs:median(native,'target_ms'), combMs:median(comb,'target_ms'),
  gatewayMs:median(kept.filter(r => r.arm === 'comb'),'gate'),
  extraUncachedPercent: (100*(uncached(totals.comb)/uncached(totals.native)-1)).toFixed(1)})

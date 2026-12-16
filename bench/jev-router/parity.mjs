import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { decidePreload } from '../../dist/src/gateway/preload.js';
import { loadLibrary, loadSuite, percentile } from './lib.mjs';

const { dir, tasks } = loadSuite('test');
const { skills } = await loadLibrary(dir);
const allowed = new Set(skills.map(skill => skill.name));
const probability = p => Number.isFinite(p) && p >= 0 && p <= 1;

function complete(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return false;
  const entries = Object.entries(map);
  return entries.length === allowed.size && entries.every(([name,p]) => allowed.has(name) && probability(p))
    && Math.abs(entries.reduce((sum,[,p]) => sum + p, 0) - 1) <= 0.001;
}

export function parity(rows) {
  const cases = new Map(rows.map(row => [row.id, row]));
  if (allowed.size !== 80 || tasks.length !== 81 || rows.length !== tasks.length || cases.size !== tasks.length
      || new Set(rows.map(row => row.model)).size !== 1) throw new Error('Expected one model and all 81 unique V2 cases');
  const errors = [];
  for (const { id, target } of tasks) {
    const row = cases.get(id);
    if (!row || typeof row.model !== 'string' || !row.model.trim() || !Number.isFinite(row.ms) || row.ms < 0
        || !complete(row.a) || !complete(row.b) || !probability(row.fit)) throw new Error('Invalid response for ' + id);
    const { skill } = decidePreload({
      pick_a: { probabilities: row.a }, pick_b: { probabilities: row.b }, any_fits: { probabilityTrue: row.fit },
    }, allowed);
    if (skill !== target) errors.push({ id, target, skill });
  }
  const times = rows.map(row => row.ms);
  return { model: rows[0].model, v2Pass: errors.length === 0, errors, medianMs: percentile(times,.5), p95Ms: percentile(times,.95) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = parity(readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line)));
  console.log(JSON.stringify(result, null, 2));
  if (!result.v2Pass) process.exitCode = 1;
}

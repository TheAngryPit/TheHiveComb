import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { cases } from '../outcomes/v3/cases.mjs';

const targets = new Map(cases.map(item => [item.id, item.skill]));
const conditions = ['none', 'manual', 'native', 'comb', 'native-index'];
const count = n => Number.isSafeInteger(n) && n >= 0;

function spread(values) {
  const sorted = values.filter(v => v !== null).sort((a,b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (!sorted.length) return null;
  return { n: sorted.length, median: (sorted[mid] + sorted[sorted.length - mid - 1]) / 2, min: sorted[0], max: sorted.at(-1) };
}

export function summarize(records) {
  const seen = new Set();
  for (const row of records) {
    const key = row.task + '/' + row.arm;
    if (seen.has(key)) throw new Error('duplicate task and condition');
    seen.add(key);
    if (!targets.has(row.task) || !conditions.includes(row.arm) || row.model !== 'gpt-6-luna'
      || !['passed','mismatch','invalid_json','infrastructure'].includes(row.status)
      || !Array.isArray(row.loaded) || !row.loaded.every(name => cases.some(c => c.skill === name))
      || !count(row.calls) || !count(row.ms) || !(row.tokens === null || count(row.tokens))) throw new Error('invalid trial');
  }
  const valid = records.filter(r => r.status !== 'infrastructure');
  const native = new Map(valid.filter(r => r.arm === 'native').map(r => [r.task,r.status === 'passed']));
  return conditions.map(arm => {
    const rows = valid.filter(r => r.arm === arm);
    const observed = records.filter(r => r.arm === arm).length;
    const pairs = rows.filter(r => native.has(r.task));
    return {
      arm, valid: rows.length, missing: cases.length - observed, infrastructure: observed - rows.length,
      skillBudgetWarnings: rows.filter(r => r.contextWarning === true).length,
      skillBudgetUnknown: rows.filter(r => typeof r.contextWarning !== 'boolean').length,
      passed: rows.filter(r => r.status === 'passed').length,
      exactBodyObserved: rows.filter(r => r.loaded.includes(targets.get(r.task))).length,
      pairedWithNative: pairs.length,
      gains: pairs.filter(r => !native.get(r.task) && r.status === 'passed').length,
      losses: pairs.filter(r => native.get(r.task) && r.status !== 'passed').length,
      ms: spread(rows.map(r => r.ms)), tokens: spread(rows.map(r => r.tokens)), calls: spread(rows.map(r => r.calls)),
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = [];
  for (const file of process.argv.slice(2)) {
    for (const line of (await readFile(file, 'utf8')).split('\n').filter(Boolean)) rows.push(JSON.parse(line));
  }
  if (!rows.length) throw new Error('Supply Luna JSONL files from one pass');
  console.log(JSON.stringify(summarize(rows), null, 2));
}

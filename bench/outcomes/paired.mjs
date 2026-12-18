import { readFileSync } from 'node:fs';

const median = values => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted.at(-mid - 1)) / 2;
};

export function compare(panel, rows, baseline, candidate) {
  const expected = new Map(panel.map(task => [task.id, task.target]));
  if (!expected.size || expected.size !== panel.length || baseline === candidate) throw Error('Invalid comparison');
  const arms = [baseline, candidate].map(arm => {
    const cells = new Map();
    for (const row of rows.filter(r => r.arm === arm)) {
      const key = row.id + '/' + row.rep;
      if (!expected.has(row.id) || expected.get(row.id) !== row.target || ![1, 2].includes(row.rep)
        || cells.has(key) || row.valid !== true || row.complete !== true) throw Error('Invalid trial ' + key);
      if (![row.input, row.cached, row.output, row.ms].every(n => Number.isSafeInteger(n) && n >= 0)
        || row.cached > row.input || !row.ms || !row.input || row.input + row.output !== row.tokens) throw Error('Invalid usage ' + key);
      cells.set(key, row);
    }
    if (cells.size !== 2 * panel.length) throw Error('Incomplete arm ' + arm);
    return cells;
  });
  const result = {};
  for (const group of ['all', 'neutral', 'skill']) {
    const keys = [...arms[0].keys()].filter(k => group === 'all' || (arms[0].get(k).target === null) === (group === 'neutral'));
    if (!keys.length) continue;
    const [control, treatment] = arms.map(cells => {
      const trials = keys.map(k => cells.get(k));
      const sum = field => trials.reduce((total, row) => total + row[field], 0);
      return { arm: trials[0].arm, medianMs: median(trials.map(r => r.ms)), fresh: sum('input') - sum('cached'),
        cached: sum('cached'), output: sum('output'), total: sum('tokens') };
    });
    const deltas = keys.map(k => arms[1].get(k).ms - arms[0].get(k).ms);
    result[group] = { pairs: keys.length, control, treatment, pairedMs: median(deltas), faster: deltas.filter(n => n < 0).length };
  }
  return result;
}

if (import.meta.main) {
  const [file, baseline, candidate] = process.argv.slice(2);
  const panel = JSON.parse(readFileSync(new URL('./codex-v1-repeat.json', import.meta.url), 'utf8'));
  const rows = readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  console.log(JSON.stringify(compare(panel, rows, baseline, candidate), null, 2));
}

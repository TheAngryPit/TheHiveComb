import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sides = ['openclaw', 'control'];
const checks = ['limiter', 'tuning', 'limits', 'errors', 'repeatability', 'relevance', 'work'];
const envKeys = ['digest', 'version', 'runtime', 'apps', 'plugins', 'catalog', 'permissions'];
const fail = message => { throw new Error(message); };
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}` : JSON.stringify(value);
const tally = values => ({ yes: values.filter(v => v === true).length, no: values.filter(v => v === false).length, unknown: values.filter(v => v == null).length });

export function procedureWithExpectedSkill(run, expected) {
  if (typeof expected !== 'string' || !expected.trim()) fail('expected skill required');
  if (run.procedureFollowed == null) return null;
  if (typeof run.procedureFollowed !== 'boolean') fail('invalid procedureFollowed');
  if (!run.procedureFollowed) return false;
  const fields = ['deliveredSkill', 'loadedSkill'];
  if (fields.some(field => field in run && run[field] !== expected)) return false;
  return fields.every(field => field in run) ? true : null;
}

export function evaluate(input) {
  if (!input || !Array.isArray(input.panel) || !input.panel.length || !Array.isArray(input.runs) || !input.runs.length) fail('panel and runs must be nonempty arrays');
  const panel = new Map();
  for (const item of input.panel) {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || panel.has(item.id) || !['target', 'neutral'].includes(item.kind) || (item.kind === 'target' ? typeof item.expectedSkill !== 'string' || !item.expectedSkill.trim() : item.expectedSkill !== null)) fail('invalid panel');
    panel.set(item.id, item);
  }
  const digest = createHash('sha256').update(JSON.stringify(input.panel)).digest('hex');
  const cells = new Map(), orders = new Set(), reps = new Set();
  let environment;
  for (const run of input.runs) {
    if (!run || !panel.has(run.caseId) || !sides.includes(run.side) || !Number.isSafeInteger(run.repetition) || run.repetition < 1 || !Number.isSafeInteger(run.order) || run.order < 1 || orders.has(run.order)) fail('invalid run identity or duplicate order');
    orders.add(run.order); reps.add(run.repetition);
    const key = JSON.stringify([run.caseId, run.side, run.repetition]);
    if (cells.has(key)) fail('duplicate cell');
    cells.set(key, run);
    if (!run.environment || typeof run.environment !== 'object' || Array.isArray(run.environment) || envKeys.some(k => !(k in run.environment) || run.environment[k] === null || run.environment[k] === '' ) || run.environment.digest !== digest) fail('invalid environment or panel digest');
    const current = canonical(run.environment);
    if (environment !== undefined && environment !== current) fail('environment mismatch');
    environment = current;
    for (const field of ['selectedSkill', 'deliveredSkill', 'loadedSkill']) if (field in run && run[field] !== null && (typeof run[field] !== 'string' || !run[field].trim())) fail(`invalid ${field}`);
    for (const field of ['applicationMarker', 'procedureFollowed', 'failed', 'eligible', 'workMeasured']) if (run[field] != null && typeof run[field] !== 'boolean') fail(`invalid ${field}`);
    if (run.durationMs != null && (typeof run.durationMs !== 'number' || !Number.isFinite(run.durationMs) || run.durationMs <= 0)) fail('invalid durationMs');
  }
  const repetitions = [...reps].sort((a,b) => a-b);
  if (repetitions.some((r,i) => r !== i+1)) fail('repetitions must be consecutive from 1');
  for (const id of panel.keys()) {
    let previousFirst;
    for (const rep of repetitions) {
      const a = cells.get(JSON.stringify([id, 'openclaw', rep])), b = cells.get(JSON.stringify([id, 'control', rep]));
      if (!a || !b) fail('incomplete pair');
      const first = a.order < b.order ? 'openclaw' : 'control';
      if (first === previousFirst) fail('pair order must alternate between repetitions');
      previousFirst = first;
    }
  }
  const contradictions = input.runs.flatMap(r => {
    const issues = [];
    if (r.deliveredSkill === null && typeof r.loadedSkill === 'string') issues.push('loaded without delivery');
    if ((r.loadedSkill === null || r.deliveredSkill === null) && r.applicationMarker === true) issues.push('application marker conflicts with observed absence');
    if (typeof r.deliveredSkill === 'string' && typeof r.loadedSkill === 'string' && r.deliveredSkill !== r.loadedSkill) issues.push('delivered and loaded skills differ');
    return issues.map(issue => ({caseId:r.caseId, side:r.side, repetition:r.repetition, issue}));
  });
  const targetTallies = runs => {
    const expected = r => panel.get(r.caseId).expectedSkill;
    const matches = field => tally(runs.map(r => field in r ? r[field] === expected(r) : null));
    return {
      selection: matches('selectedSkill'),
      delivered: matches('deliveredSkill'),
      loaded: matches('loadedSkill'),
      application: tally(runs.map(r => r.applicationMarker)),
      procedure: tally(runs.map(r => r.procedureFollowed)),
      procedureWithExpectedSkill: tally(runs.map(r => procedureWithExpectedSkill(r, expected(r)))),
    };
  };
  const result = {};
  for (const side of sides) {
    const runs = input.runs.filter(r => r.side === side);
    const targets = runs.filter(r => panel.get(r.caseId).kind === 'target');
    const neutral = runs.filter(r => panel.get(r.caseId).kind === 'neutral');
    const falsePositive = (r, field) => !(field in r) ? null : r[field] !== null;
    result[side] = {
      ...targetTallies(targets),
      neutralFalsePositives: Object.fromEntries(['selectedSkill','deliveredSkill','loadedSkill'].map(f => [f, tally(neutral.map(r => falsePositive(r, f)))])),
      failures: tally(runs.map(r => r.failed)),
    };
  }
  const commonEligible = tally([...panel.values()].filter(p => p.kind === 'target').flatMap(p => repetitions.map(rep => {
    const a = cells.get(JSON.stringify([p.id, 'openclaw', rep])).eligible, b = cells.get(JSON.stringify([p.id, 'control', rep])).eligible;
    return a === false || b === false ? false : a === true && b === true ? true : null;
  })));
  const commonEligibleExact = Object.fromEntries(sides.map(side => {
    const eligibleRuns = input.runs.filter(r => r.side === side && panel.get(r.caseId).kind === 'target' && r.eligible === true && cells.get(JSON.stringify([r.caseId, side === 'openclaw' ? 'control' : 'openclaw', r.repetition])).eligible === true);
    return [side, targetTallies(eligibleRuns)];
  }));
  const missing = checks.filter(k => typeof input.performance?.[k] !== 'string' || !input.performance[k].trim());
  if (input.runs.some(r => typeof r.environment.model !== 'string' || !r.environment.model.trim() || typeof r.environment.host !== 'string' || !r.environment.host.trim())) missing.push('model and host identity');
  if (sides.some(side => {
    const identifiers = input.runs.filter(r => r.side === side).map(r => r.configuration);
    return identifiers.some(id => typeof id !== 'string' || !id.trim()) || new Set(identifiers).size !== 1;
  })) missing.push('stable configuration identity for each side');
  if (input.runs.some(r => {
    const prompt = panel.get(r.caseId).prompt;
    return typeof prompt !== 'string' || !prompt.trim() || r.promptDigest !== createHash('sha256').update(prompt).digest('hex');
  })) missing.push('prompt digest bound to panel prompt');
  if ([...panel.keys()].some(id => repetitions.some((rep, i) => {
    if (!i) return false;
    const get = (side, n) => cells.get(JSON.stringify([id, side, n])).order;
    return Math.max(...sides.map(side => get(side, repetitions[i-1]))) >= Math.min(...sides.map(side => get(side, rep)));
  }))) missing.push('chronological repetition order');
  if (repetitions.length < 5) missing.push('at least five alternating repetitions');
  if (input.runs.some(r => r.workMeasured !== true || r.durationMs == null)) missing.push('measured work and duration for every run');
  if (contradictions.length) missing.push('contradictory observations');
  if (input.runs.some(r => r.failed !== false)) missing.push('known successful outcomes for every run');
  return { panelDigest: digest, repetitions: repetitions.length, descriptive: { sides: result, commonEligibleTargets: commonEligible, commonEligibleExact, contradictions }, performance: { eligible: missing.length === 0, missing } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) fail('usage: node evidence.mjs input.json');
    console.log(JSON.stringify(evaluate(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2));
  } catch (error) { console.error(error instanceof SyntaxError ? 'invalid input JSON' : error.code ? 'cannot read input' : error.message); process.exitCode = 1; }
}

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const { evaluate } = await import(pathToFileURL(resolve(process.argv[2] || 'bench/evolution/evidence.mjs')));
const panel = [{ id: 'target', kind: 'target', expectedSkill: 'skill', prompt: 'target prompt' }, { id: 'neutral', kind: 'neutral', expectedSkill: null, prompt: 'neutral prompt' }];
const digest = createHash('sha256').update(JSON.stringify(panel)).digest('hex');
const environment = { digest, version: 'v', runtime: 'r', apps: 'a', plugins: 'p', catalog: 'c', permissions: 'p', model: 'm', host: 'h' };
const performance = Object.fromEntries(['limiter', 'tuning', 'limits', 'errors', 'repeatability', 'relevance', 'work'].map(k => [k, 'documented']));
function fixture(repetitions = 5) {
  const runs = []; let order = 0;
  for (const p of panel) for (let rep = 1; rep <= repetitions; rep++) {
    for (const side of rep % 2 ? ['openclaw', 'control'] : ['control', 'openclaw'])
      runs.push({caseId: p.id, side, repetition: rep, order: ++order, environment: {...environment}, configuration: side, promptDigest: createHash('sha256').update(p.prompt).digest('hex'), failed: false, workMeasured: true, durationMs: 1});
  }
  return { panel, runs, performance: {...performance} };
}
let cases = 0;
for (const delivered of [undefined, null, 'skill', 'other']) for (const loaded of [undefined, null, 'skill', 'other']) for (const applied of [undefined, null, false, true]) {
  const input = fixture(1);
  const run = input.runs.find(r => r.caseId === 'target' && r.side === 'openclaw');
  run.selectedSkill = 'skill';
  for (const [k,v] of Object.entries({deliveredSkill:delivered, loadedSkill:loaded, applicationMarker:applied})) if (v !== undefined) run[k] = v;
  const side = evaluate(input).descriptive.sides.openclaw;
  assert.deepEqual(side.selection, {yes:1,no:0,unknown:0});
  for (const [field, value] of [['delivered',delivered], ['loaded',loaded]]) assert.deepEqual(side[field], {yes:+(value === 'skill'), no:+(value !== undefined && value !== 'skill'), unknown:+(value === undefined)});
  assert.deepEqual(side.application, {yes:+(applied === true), no:+(applied === false), unknown:+(applied == null)});
  cases++;
}
for (const delivered of [undefined, null, 'skill', 'other']) for (const loaded of [undefined, null, 'skill', 'other']) for (const followed of [undefined, null, false, true]) {
  const input = fixture(1);
  const run = input.runs.find(r => r.caseId === 'target' && r.side === 'openclaw');
  const other = input.runs.find(r => r.caseId === 'target' && r.side === 'control');
  run.eligible = true; other.eligible = true;
  for (const [k,v] of Object.entries({deliveredSkill:delivered, loadedSkill:loaded, procedureFollowed:followed})) if (v !== undefined) run[k] = v;
  const outcome = followed == null ? null : followed === false ? false : (delivered !== undefined && delivered !== 'skill') || (loaded !== undefined && loaded !== 'skill') ? false : delivered === 'skill' && loaded === 'skill' ? true : null;
  const expected = {yes:+(outcome === true),no:+(outcome === false),unknown:+(outcome === null)};
  const result = evaluate(input).descriptive;
  assert.deepEqual(result.sides.openclaw.procedureWithExpectedSkill, expected);
  assert.deepEqual(result.commonEligibleExact.openclaw.procedureWithExpectedSkill, expected);
  assert.deepEqual(result.sides.openclaw.procedure, {yes:+(followed === true),no:+(followed === false),unknown:+(followed == null)});
  cases++;
}
{
  const input = fixture(2);
  for (const run of input.runs.filter(r => r.caseId === 'target')) {
    run.eligible = run.repetition === 1;
    Object.assign(run, {deliveredSkill:'skill', loadedSkill:'skill', procedureFollowed:true});
  }
  const out = evaluate(input).descriptive;
  assert.deepEqual(out.sides.openclaw.procedureWithExpectedSkill, {yes:2,no:0,unknown:0});
  assert.deepEqual(out.commonEligibleExact.openclaw.procedureWithExpectedSkill, {yes:1,no:0,unknown:0});
  cases++;
}
for (const key of Object.keys(environment)) { const input = fixture(); input.runs[1].environment[key] += 'x'; assert.throws(() => evaluate(input)); cases++; }
assert.equal(evaluate(fixture()).performance.eligible, true); cases++;
assert.equal(evaluate(fixture(4)).performance.eligible, false); cases++;
for (const key of ['model', 'host']) { const input = fixture(); for (const run of input.runs) delete run.environment[key]; assert.equal(evaluate(input).performance.eligible, false); cases++; }
for (const key of ['configuration', 'promptDigest']) { const input = fixture(); delete input.runs[0][key]; assert.equal(evaluate(input).performance.eligible, false); cases++; }
{ const input = fixture(); input.runs[0].configuration = 'different'; assert.equal(evaluate(input).performance.eligible, false); cases++; }
{ const input = fixture(); input.runs[0].promptDigest = 'wrong'; assert.equal(evaluate(input).performance.eligible, false); cases++; }
{ const input = fixture(); for (const run of input.runs.filter(r => r.caseId === 'target')) { if (run.repetition === 1) run.order += 2; else if (run.repetition === 2) run.order -= 2; } assert.equal(evaluate(input).performance.eligible, false); cases++; }
{ const input = fixture(); Object.assign(input.runs[0], {deliveredSkill: null, loadedSkill: 'skill'}); const out = evaluate(input); assert.equal(out.performance.eligible, false); assert.ok(out.descriptive.contradictions.length); cases++; }
for (const key of Object.keys(performance)) { const input = fixture(); delete input.performance[key]; assert.equal(evaluate(input).performance.eligible, false); cases++; }
for (const [key,value] of [['workMeasured',false],['workMeasured',null],['durationMs',null],['failed',true],['failed',null]]) {const input=fixture(); input.runs[0][key]=value; assert.equal(evaluate(input).performance.eligible,false); cases++;}
{
  const input = fixture();
  input.runs[0].deliveredSkill = null;
  delete input.runs[0].loadedSkill;
  input.runs[0].applicationMarker = true;
  assert.equal(evaluate(input).performance.eligible, false);
  cases++;
}
console.log(`PASS ${cases} generated and gate cases`);

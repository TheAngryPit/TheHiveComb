import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { evaluate } from './evidence.mjs';

function fixture(count = 5) {
  const panel = [{id:'target',kind:'target',expectedSkill:'skill',prompt:'target prompt'}, {id:'neutral',kind:'neutral',expectedSkill:null,prompt:'neutral prompt'}];
  const environment = {digest:createHash('sha256').update(JSON.stringify(panel)).digest('hex'),version:'1',model:'test-model',host:'test-host',runtime:'node',apps:[],plugins:[],catalog:'v1',permissions:'same'};
  const runs = [];
  for (const p of panel) for (let repetition = 1; repetition <= count; repetition++) for (const side of repetition % 2 ? ['openclaw','control'] : ['control','openclaw']) runs.push({caseId:p.id,side,repetition,order:runs.length+1,environment,configuration:side,promptDigest:createHash('sha256').update(p.prompt).digest('hex'),selectedSkill:p.expectedSkill,deliveredSkill:p.expectedSkill,loadedSkill:p.expectedSkill,applicationMarker:p.kind === 'target',failed:false,eligible:true,workMeasured:true,durationMs:3});
  return {panel,runs,performance:Object.fromEntries(['limiter','tuning','limits','errors','repeatability','relevance','work'].map(k => [k,'evidence']))};
}

test('reports distinct evidence and eligibility', () => {
  const input = fixture();
  delete input.runs[0].deliveredSkill;
  input.runs[0].loadedSkill = null;
  input.runs[0].applicationMarker = null;
  input.runs[10].selectedSkill = 'unexpected';
  const output = evaluate(input);
  assert.deepEqual(output.descriptive.sides.openclaw.selection, {yes:5,no:0,unknown:0});
  assert.equal(output.descriptive.sides.openclaw.delivered.unknown, 1);
  assert.equal(output.descriptive.sides.openclaw.loaded.no, 1);
  assert.equal(output.descriptive.sides.openclaw.application.unknown, 1);
  assert.equal(output.descriptive.sides.openclaw.neutralFalsePositives.selectedSkill.yes, 1);
  assert.equal(output.performance.eligible, true);
});

test('pilot and incomplete proof cannot claim performance eligibility', () => {
  const input = fixture(2);
  input.runs[0].workMeasured = null;
  delete input.performance.limiter;
  const out = evaluate(input);
  assert.equal(out.performance.eligible, false);
  assert.ok(out.performance.missing.includes('limiter'));
  assert.ok(out.performance.missing.includes('at least five alternating repetitions'));
});

test('rejects duplicate, missing, mismatched and unbound runs', () => {
  for (const mutate of [x => x.runs.push({...x.runs[0],order:100}), x => x.runs.pop(), x => {x.runs[0].environment = {...x.runs[0].environment,version:'other'};}, x => {x.panel[0].expectedSkill = 'other';}, x => {x.runs[2].order = 99;}]) {
    const input = fixture(); mutate(input); assert.throws(() => evaluate(input));
  }
});

test('CLI fails on invalid input', () => {
  const result = spawnSync(process.execPath, ['bench/evolution/evidence.mjs', '/nonexistent'], {encoding:'utf8'});
  assert.notEqual(result.status, 0);
});

test('CLI returns JSON for a valid panel', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'evidence-test-')), 'input.json');
  writeFileSync(path, JSON.stringify(fixture()));
  const result = spawnSync(process.execPath, ['bench/evolution/evidence.mjs', path], {encoding:'utf8'});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).performance.eligible, true);
});

test('performance needs matched host, stable configurations, prompt binding and chronological pairs', () => {
  const mutations = [
    x => { delete x.runs[0].environment.host; },
    x => { x.runs[0].configuration = 'changed'; },
    x => { x.runs[0].promptDigest = 'wrong'; },
    x => { [x.runs[0].order, x.runs[1].order, x.runs[4].order, x.runs[5].order] = [x.runs[4].order, x.runs[5].order, x.runs[0].order, x.runs[1].order]; },
    x => { x.runs[0].failed = null; },
    x => { x.runs[0].workMeasured = null; },
  ];
  for (const mutate of mutations) {
    const input = fixture(); mutate(input);
    assert.equal(evaluate(input).performance.eligible, false);
  }
});

test('matched eligible totals exclude non-common cells and retain unknowns', () => {
  const input = fixture();
  input.runs[1].eligible = false;
  delete input.runs[2].selectedSkill;
  const out = evaluate(input).descriptive;
  assert.deepEqual(out.commonEligibleTargets, {yes:4,no:1,unknown:0});
  assert.equal(out.commonEligibleExact.control.selection.unknown, 1);
  assert.equal(out.commonEligibleExact.openclaw.selection.yes, 4);
});

test('separates procedural outcome, formatting and verified skill attribution', () => {
  const input = fixture();
  const runs = input.runs.filter(r => r.caseId === 'target' && r.side === 'openclaw');
  runs[0].procedureFollowed = true;
  runs[0].applicationMarker = false;
  runs[1].procedureFollowed = true;
  runs[1].deliveredSkill = 'other';
  runs[1].loadedSkill = 'other';
  runs[2].procedureFollowed = true;
  delete runs[2].deliveredSkill;
  runs[3].procedureFollowed = false;
  runs[4].procedureFollowed = null;
  const out = evaluate(input).descriptive;
  assert.deepEqual(out.sides.openclaw.application, {yes:4,no:1,unknown:0});
  assert.deepEqual(out.sides.openclaw.procedure, {yes:3,no:1,unknown:1});
  assert.deepEqual(out.sides.openclaw.procedureWithExpectedSkill, {yes:1,no:2,unknown:2});
  assert.deepEqual(out.commonEligibleExact.openclaw.procedure, out.sides.openclaw.procedure);
  assert.deepEqual(out.commonEligibleExact.openclaw.procedureWithExpectedSkill, out.sides.openclaw.procedureWithExpectedSkill);
  assert.deepEqual(out.sides.control.procedure, {yes:0,no:0,unknown:5});
});

test('rejects invalid procedural observations without changing historical performance gates', () => {
  const input = fixture();
  const prior = evaluate(input);
  assert.equal(prior.performance.eligible, true);
  assert.deepEqual(prior.descriptive.sides.openclaw.procedure, {yes:0,no:0,unknown:5});
  input.runs[0].procedureFollowed = 'yes';
  assert.throws(() => evaluate(input), /invalid procedureFollowed/);
});

test('procedure attribution distinguishes an observed absence from a missing observation', () => {
  const input = fixture();
  const runs = input.runs.filter(r => r.caseId === 'target' && r.side === 'openclaw');
  for (const run of runs) run.procedureFollowed = true;
  runs[0].deliveredSkill = null;
  runs[0].loadedSkill = null;
  delete runs[1].loadedSkill;
  runs[2].loadedSkill = 'other';
  runs[2].deliveredSkill = 'other';
  const totals = evaluate(input).descriptive.sides.openclaw;
  assert.deepEqual(totals.procedure, {yes:5,no:0,unknown:0});
  assert.deepEqual(totals.procedureWithExpectedSkill, {yes:2,no:2,unknown:1});
});

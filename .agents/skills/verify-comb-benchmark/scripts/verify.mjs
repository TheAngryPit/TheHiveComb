#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const evidence = '.agents/skills/verify-comb-benchmark/evidence/latest.json';
const checks = [];
function run(name, args, expected = 0) {
  const result = spawnSync('node', args, { encoding: 'utf8', timeout: name === 'openclaw-live' ? 450000 : 180000 });
  checks.push({ name, args, status: result.status, signal: result.signal, error: result.error?.message, stdout: result.stdout, stderr: result.stderr });
  assert.equal(result.status, expected, `${name}: unexpected exit`);
  return result;
}
try {
  const version = run('doctor-version', ['--version']);
  assert.ok(Number(version.stdout.slice(1).split('.')[0]) >= 26, 'Node 26 or newer required');
  assert.ok(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--live'), 'expected no arguments or --live');
  run('frozen-panels-and-bounded-verification', ['--test', 'bench/evolution/continuity.test.mjs', 'bench/evolution/evidence.test.mjs', 'bench/evolution/openclaw-live.test.mjs']);
  const discoveryTests = ['integrations/openclaw/guidance.test.js', 'integrations/openclaw/adaptive.test.js', 'bench/rosetta/tiny.test.mjs', 'dist/tests/openclaw-plugin.test.js', 'dist/tests/openclaw-discovery.test.js', 'dist/tests/unicode-search.test.js'];
  for (const file of ['bench/outcomes/paired.mjs', 'bench/outcomes/codex-v1-usage.jsonl', 'bench/evolution/preroll.mjs', ...discoveryTests]) assert.ok(existsSync(file), `missing ${file}`);
  for (const arm of ['native', 'limited']) {
    const result = run(`paired-${arm}`, ['bench/outcomes/paired.mjs', 'bench/outcomes/codex-v1-usage.jsonl', arm, 'compact']);
    assert.equal(JSON.parse(result.stdout).all.pairs, 32);
  }
  const negative = spawnSync('node', ['bench/outcomes/paired.mjs', 'bench/outcomes/codex-v1-usage.jsonl', 'native', 'mismatched'], { encoding: 'utf8' });
  checks.push({ name: 'paired-mismatched-negative', status: negative.status, stdout: negative.stdout, stderr: negative.stderr });
  assert.notEqual(negative.status, 0);
  assert.match(negative.stderr, /Incomplete arm/);
  const router = JSON.parse(run('jev-v2-recorded', ['bench/jev-router/parity.mjs', 'bench/jev-router/runs/v4.test.repeat-20261215.responses.jsonl']).stdout);
  assert.equal(router.v2Pass, true);
  assert.deepEqual(router.errors, []);
  const simulation = JSON.parse(run('preroll-simulation', ['bench/evolution/preroll.mjs']).stdout);
  assert.equal(simulation.schema, 'thehivecomb.preroll.simulation.v1');
  assert.equal(simulation.safety.partialTextTransmitted, false);
  assert.equal(simulation.safety.skillsActivated, 0);
  const assessment = JSON.parse(run('evidence-cli-synthetic', ['bench/evolution/evidence.mjs', '.agents/skills/verify-comb-benchmark/features/evidence-input.json']).stdout);
  assert.equal(assessment.repetitions, 5);
  assert.equal(assessment.performance.eligible, false);
  assert.ok(assessment.performance.missing.includes('limiter'));
  run('openclaw-plugin-synthetic-tests', ['--test', ...discoveryTests]);
  const live = process.argv[2] === '--live';
  const smoke = JSON.parse(run('openclaw-' + (live ? 'live' : 'dry'), ['bench/evolution/openclaw-live.mjs', ...(live ? ['--live'] : [])]).stdout);
  assert.equal(smoke.mode, live ? 'live' : 'dry');
  const panel = [['humanizer', 'humanizer'], ['arithmetic', null], ['readme', 'openclaw-readme-standard']];
  assert.deepEqual((live ? smoke.results : smoke.cases).map(r => [live ? r.case : r.id, r.expected]), panel);
  if (live) {
    assert.ok(smoke.results.every(r => r.selection_matches && r.delivery === (r.expected ? 'confirmed' : 'not_selected')));
  }
  console.log('Benchmark verification passed; evidence: ' + evidence);
} catch (error) {
  checks.push({ name: 'failure', message: error.message });
  console.error(error.message);
  process.exitCode = 1;
} finally {
  mkdirSync('.agents/skills/verify-comb-benchmark/evidence', { recursive: true });
  writeFileSync(evidence, JSON.stringify({ generatedAt: new Date().toISOString(), checks }, null, 2) + '\n');
}

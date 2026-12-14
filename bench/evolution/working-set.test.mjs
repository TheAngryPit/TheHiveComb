import assert from 'node:assert/strict';
import test from 'node:test';
import { benchmark, WorkingSet } from './working-set.mjs';

function catalog(entries, authorizedNames = new Set(entries.map(entry => entry.name))) {
  return new WorkingSet(entries, authorizedNames);
}

function visible(result) {
  return result.output ? JSON.parse(result.output) : null;
}

test('idle and negative discovery emit no instructions', () => {
  const set = catalog([{ name: 'release-check', description: 'verify a staged release' }]);
  assert.deepEqual(set.discover(''), { status: 'idle', output: '' });
  assert.deepEqual(set.discover('  '), { status: 'idle', output: '' });
  assert.deepEqual(set.discover('unlisted capability'), { status: 'no_match', output: '' });
});

test('exact lookup and indexed discovery expose only explicitly authorized entries', () => {
  const entries = [
    { name: 'release-check', description: 'verify a staged release canaryx41' },
    { name: 'private-audit', description: 'private audit trail canaryx42' },
  ];
  const set = catalog(entries, new Set(['release-check']));
  assert.equal(set.size, 1);
  assert.equal(set.lookupExact('release-check').name, 'release-check');
  assert.equal(set.lookupExact('private-audit'), null);
  assert.equal(visible(set.discover('canaryx41')).skills[0].name, 'release-check');
  assert.equal(set.discover('canaryx42').output, '');
  assert.equal(set.discover('$private-audit').output, '');
  assert.equal(set.discover('$release-check-old').output, '');
});

test('equally relevant skills produce an ambiguity result without arbitrary selection', () => {
  const set = catalog([
    { name: 'deploy-prod', description: 'deploy production release' },
    { name: 'deploy-stage', description: 'deploy staging release' },
  ]);
  const result = set.discover('deploy');
  assert.equal(result.status, 'ambiguous');
  assert.deepEqual(visible(result).skills.map(skill => skill.name), ['deploy-prod', 'deploy-stage']);
  assert.equal(set.discover('deploy production').status, 'found');
  assert.equal(visible(set.discover('deploy production')).skills[0].name, 'deploy-prod');
});

test('revocation removes exact and inverted visibility immediately', () => {
  const set = catalog([
    { name: 'incident-runbook', description: 'incident recovery canaryxsecret' },
    { name: 'safe-runbook', description: 'safe recovery canaryxsafe' },
  ]);
  assert.equal(set.discover('canaryxsecret').status, 'found');
  assert.equal(set.revoke('incident-runbook'), true);
  assert.equal(set.revoke('incident-runbook'), false);
  assert.equal(set.lookupExact('incident-runbook'), null);
  assert.equal(set.discover('$incident-runbook').output, '');
  assert.equal(set.discover('canaryxsecret').output, '');
  assert.equal(set.discover('canaryxsafe').status, 'found');
  assert.equal(set.size, 1);
});

test('multi-term search does not combine partial matches from separate skills', () => {
  const set = catalog([
    { name: 'alpha-guide', description: 'alpha procedure' },
    { name: 'beta-guide', description: 'beta procedure' },
  ]);
  assert.deepEqual(set.discover('alpha beta'), { status: 'no_match', output: '' });
});

test('all discovery output stays within 500 UTF-8 bytes', () => {
  const name = 'safe-skill';
  const description = '多字节説明\u0000"'.repeat(100);
  const set = catalog([{ name, description }]);
  const result = set.discover(`$${name}`);
  assert.equal(result.status, 'found');
  assert.ok(Buffer.byteLength(result.output, 'utf8') <= 500);
  assert.equal(visible(result).skills[0].name, name);
  assert.ok(visible(result).skills[0].description.length < description.length);
  const escapedName = '技能"\n'.repeat(60);
  const escaped = catalog([{ name: escapedName, description: 'safe' }]).discover(escapedName);
  assert.equal(escaped.status, 'unavailable');
  assert.deepEqual(visible(escaped), { status: 'unavailable', skills: [] });
  const tooLongName = 'x'.repeat(600);
  const tooLong = catalog([{ name: tooLongName, description: 'complete exact match' }]).discover(tooLongName);
  assert.equal(tooLong.status, 'unavailable');
  assert.deepEqual(visible(tooLong), { status: 'unavailable', skills: [] });
  assert.ok(Buffer.byteLength(set.discover('').output, 'utf8') === 0);
});

test('offline scale benchmark covers 100 through 100000 authorized synthetic skills', () => {
  const rows = benchmark({ samples: 2, batchSize: 1 });
  assert.deepEqual(rows.map(row => row.size), [100, 1_000, 10_000, 100_000]);
  for (const row of rows) {
    assert.equal(row.authorized, row.size);
    assert.ok(row.exactMapP95Us >= 0);
    assert.ok(row.invertedP95Us >= 0);
    assert.ok(row.maxOutputBytes <= 500);
    assert.equal(row.idleOutputBytes, 0);
  }
});

test('broad searches return a bounded serialized ambiguity', () => {
  const set = catalog(Array.from({ length: 513 }, (_, i) => ({ name: 'task-' + i, description: 'shared' })));
  assert.deepEqual(visible(set.discover('shared')), { status: 'ambiguous', skills: [] });
});

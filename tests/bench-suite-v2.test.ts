import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { loadSuite, shippedSuiteDir, suiteProblems } from '../src/bench/suite.js';

const lookalikes: ReadonlyArray<readonly [added: string, twin: string]> = [
  ['debug-ci-runner-failure', 'debug-flaky-test'],
  ['profile-slow-endpoint', 'debug-slow-query'],
  ['draft-deprecation-notice', 'write-release-notes'],
  ['write-migration-guide', 'check-api-breaking-changes'],
  ['plan-database-cutover', 'plan-db-migration'],
  ['run-project-retrospective', 'write-postmortem'],
  ['design-csv-import-feature', 'clean-messy-csv'],
  ['debug-container-crash', 'write-dockerfile'],
  ['evaluate-technology-options', 'write-architecture-decision-record'],
  ['internationalize-ui', 'fix-timezone-bugs'],
  ['design-oncall-rotation', 'write-oncall-handoff'],
  ['tighten-typescript-strictness', 'convert-module-to-typescript'],
  ['write-data-purge-job', 'write-sql-backfill'],
  ['tune-noisy-alerts', 'triage-alert'],
  ['automate-manual-ops-task', 'write-operations-runbook'],
  ['respond-to-review-comments', 'review-pull-request'],
  ['run-threat-model', 'review-security-diff'],
  ['triage-dependency-vulnerability', 'upgrade-major-dependency'],
  ['write-integration-tests', 'write-unit-tests'],
  ['split-large-pull-request', 'write-pr-description'],
  ['set-up-release-automation', 'cut-release'],
  ['write-customer-incident-email', 'draft-status-page-update'],
  ['write-contributing-guide', 'write-project-readme'],
  ['write-error-messages', 'edit-prose-for-clarity'],
  ['analyze-ab-test', 'write-analytics-sql'],
  ['symbolicate-crash-report', 'analyze-stack-trace'],
  ['define-slos', 'add-observability'],
  ['rotate-leaked-credential', 'manage-env-secrets'],
  ['break-down-epic', 'estimate-task'],
  ['clean-up-feature-flags', 'plan-feature-flag-rollout'],
];

test('suite v2 keeps every v1 skill byte for byte and adds exactly one lookalike per v1 twin', async () => {
  const [v1, v2] = await Promise.all([loadSuite(shippedSuiteDir('v1')), loadSuite(shippedSuiteDir('v2'))]);
  const v1Names = new Set(v1.skills.map((skill) => skill.name));
  for (const skill of v1.skills) {
    const copy = v2.skills.find((candidate) => candidate.name === skill.name);
    assert.ok(copy, `v2 is missing v1 skill ${skill.name}`);
    assert.equal(await fs.readFile(path.join(copy.dir, 'SKILL.md'), 'utf8'), await fs.readFile(path.join(skill.dir, 'SKILL.md'), 'utf8'), `${skill.name} changed between v1 and v2`);
  }
  const added = v2.skills.map((skill) => skill.name).filter((name) => !v1Names.has(name)).sort();
  assert.deepEqual(added, lookalikes.map(([name]) => name).sort());
  for (const [, twin] of lookalikes) assert.ok(v1Names.has(twin), `${twin} is not a v1 skill`);
});

test('suite v2 has a test task on both sides of every lookalike pair and breaks only the v1 size rule', async () => {
  const suite = await loadSuite(shippedSuiteDir('v2'));
  assert.deepEqual(suiteProblems(suite), [`the suite has ${suite.skills.length} skills; v1 needs 40 to 60`]);
  const tested = new Set(suite.tasks.filter((task) => task.split === 'test').map((task) => task.target));
  for (const [added, twin] of lookalikes) {
    assert.ok(tested.has(added), `no test task targets ${added}`);
    assert.ok(tested.has(twin), `no test task targets ${twin}`);
  }
});

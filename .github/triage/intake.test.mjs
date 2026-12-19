import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan, run } from './intake.mjs';

const issue = (labels = [], extra = {}) => ({
  number: 62,
  title: 'Bug: failure',
  state: 'open',
  user: { login: 'holger', type: 'User' },
  labels: labels.map((name) => ({ name })),
  ...extra,
});
test('new issue gets triage and template category; retry is idempotent', () => {
  assert.deepEqual(plan(issue(), 'issues', 'opened'), [{ add: 'bug' }, { add: 'needs-triage' }]);
  assert.deepEqual(plan(issue(['needs-triage', 'bug']), 'issues', 'opened'), []);
  assert.deepEqual(plan(issue([], { title: 'Feature: thing' }), 'workflow_dispatch'), [
    { add: 'enhancement' },
    { add: 'needs-triage' },
  ]);
});
test('does not override human triage or infer a conflicting category', () => {
  for (const state of ['needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix'])
    assert.deepEqual(plan(issue([state]), 'issues', 'edited'), []);
  assert.deepEqual(
    plan(issue(['needs-info', 'ready-for-human']), 'issue_comment', 'created', { login: 'holger' }),
    [],
  );
  assert.deepEqual(plan(issue(['enhancement']), 'schedule'), [{ add: 'needs-triage' }]);
});
test('reporter reply returns waiting issues to triage, other comments do not', () => {
  assert.deepEqual(
    plan(issue(['needs-info']), 'issue_comment', 'created', { login: 'holger', type: 'User' }),
    [{ remove: 'needs-info' }, { add: 'needs-triage' }],
  );
  assert.deepEqual(
    plan(issue(['needs-info']), 'issue_comment', 'created', { login: 'other', type: 'User' }),
    [],
  );
  assert.deepEqual(
    plan(issue(['needs-info']), 'issue_comment', 'created', { login: 'holger', type: 'Bot' }),
    [],
  );
});
test('PRs, bots, closed issues and unexpected events are ignored', () => {
  assert.deepEqual(plan(issue([], { pull_request: {} }), 'issues', 'opened'), []);
  assert.deepEqual(plan(issue([], { user: { type: 'Bot' } }), 'schedule'), []);
  assert.deepEqual(plan(issue([], { state: 'closed' }), 'issues', 'opened'), []);
  assert.deepEqual(plan(issue(), 'push'), []);
});
test('live reporter reply is checked against latest waiting label', async () => {
  for (const [waiting, reply, expected] of [
    ['2026-01-03', '2026-01-02', false],
    ['2026-01-01', '2026-01-02', true],
  ]) {
    const calls = [];
    await run({
      event: 'issue_comment',
      payload: {
        action: 'created',
        issue: { number: 62 },
        comment: { id: 123, user: { login: 'holger', type: 'User' } },
      },
      request: async (...args) => {
        calls.push(args);
        if (args[1].includes('/timeline?'))
          return [
            { event: 'labeled', label: { name: 'needs-info' }, created_at: waiting },
            { event: 'commented', id: 123, user: { login: 'holger', type: 'User' }, created_at: reply },
          ];
        if (args[0] === 'GET') return issue(['needs-info']);
        return null;
      },
    });
    assert.equal(
      calls.some(([method]) => method === 'DELETE'),
      expected,
    );
  }
});
test('recovery paginates without treating pull requests as issues', async () => {
  const calls = [];
  await run({
    event: 'schedule',
    payload: {},
    request: async (...args) => {
      calls.push(args);
      if (args[0] === 'GET')
        return args[1].endsWith('page=1')
          ? Array.from({ length: 100 }, () => issue([], { pull_request: {} }))
          : [issue()];
      return null;
    },
  });
  assert.equal(calls.filter(([method]) => method === 'POST').length, 2);
  assert.equal(calls.filter(([method]) => method === 'GET').length, 2);
});
test('missed reporter replies are recovered while later human decisions win', async () => {
  const calls = [];
  await run({
    event: 'schedule',
    payload: {},
    request: async (...args) => {
      calls.push(args);
      if (args[1].startsWith('/issues?')) return [issue(['needs-info'])];
      if (args[1] === '/issues/62') return issue(['needs-info']);
      if (args[1].includes('/timeline?'))
        return [
          { event: 'labeled', label: { name: 'needs-info' }, created_at: '2026-01-01' },
          { event: 'commented', user: { login: 'holger', type: 'User' }, created_at: '2026-01-02' },
        ];
      return null;
    },
  });
  assert.ok(calls.some(([method, path]) => method === 'DELETE' && path.endsWith('needs-info')));
});
test('partial category write is retried and state remains absent until complete', async () => {
  assert.deepEqual(plan(issue(['bug']), 'schedule'), [{ add: 'needs-triage' }]);
  assert.deepEqual(plan(issue([], { state: 'closed' }), 'issue_comment', 'created', { login: 'holger' }), []);
  assert.deepEqual(plan(issue(['needs-info']), 'issue_comment', 'created'), []);
});

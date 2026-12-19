import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { collect, ack } from './review.mjs';
const now = '2026-12-19T12:00:00Z';
const rows = {
  issues: [
    { number: 60, html_url: 'issue', state: 'closed', updated_at: '2026-12-19T10:00:00Z' },
    { number: 62, html_url: 'open', state: 'open', updated_at: '2026-01-01T00:00:00Z' },
  ],
  pulls: [],
  releases: [{ id: 2, html_url: 'release', published_at: now }],
};
rows.issues.push({
  number: 61,
  html_url: 'pr',
  state: 'closed',
  updated_at: now,
  pull_request: { merged_at: now },
});
const fetch = (path) => rows[path.includes('/issues?') ? 'issues' : 'releases'];
test('collects open, closed followups, merged PRs and releases; ack suppresses duplicates', () => {
  const first = collect('owner/repo', null, now, fetch);
  assert.equal(first.items.length, 4);
  const state = { ...ack(first, null, 'owner/repo'), repo: 'owner/repo' };
  assert.equal(collect('owner/repo', state, now, fetch).items.length, 0);
  rows.issues[0].updated_at = '2026-12-19T12:01:00Z';
  assert.equal(collect('owner/repo', state, '2026-12-19T12:02:00Z', fetch).items[0].id, 60);
  assert.throws(() => ack(first, state, 'owner/repo'));
  assert.throws(() => ack(first, null, 'other/repo'));
});
test('failed fetch does not produce a checkpoint', () => {
  assert.throws(() =>
    collect('owner/repo', null, now, () => {
      throw new Error('offline');
    }),
  );
});

test('compares timestamps by time even with different millisecond formatting', () => {
  const items = collect('owner/repo', null, '2026-12-19T12:00:00.000Z', fetch).items;
  assert.ok(items.some((x) => x.id === 61));
});

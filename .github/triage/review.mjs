import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export function select(items, state, now) {
  const cutoff = state?.cutoff ?? new Date(Date.parse(now) - 7 * 86400000).toISOString();
  const previous = state?.seen ?? {};
  const seen = {};
  const result = [];
  for (const item of items) {
    if (!item.updated_at || Date.parse(item.updated_at) > Date.parse(now)) continue;
    if (
      (item.kind === 'issue' && item.state === 'open') ||
      Date.parse(item.updated_at) >= Date.parse(cutoff)
    ) {
      const key = `${item.kind}:${item.id}`;
      if (seen[key]) continue;
      seen[key] = item.updated_at;
      if (previous[key] !== item.updated_at) result.push(item);
    }
  }
  result.sort((a, b) => a.updated_at.localeCompare(b.updated_at) || String(a.id).localeCompare(String(b.id)));
  return { items: result, next: { cutoff: new Date(Date.parse(now) - 120000).toISOString(), seen } };
}
export function collect(repo, state, now, fetch) {
  const since = state?.cutoff ?? new Date(Date.parse(now) - 7 * 86400000).toISOString();
  const recent = fetch(
    `repos/${repo}/issues?state=all&since=${encodeURIComponent(since)}&per_page=100`,
    'issues',
  );
  const open = state ? [] : fetch(`repos/${repo}/issues?state=open&per_page=100`, 'issues');
  const issues = [...recent, ...open]
    .filter((x) => !x.pull_request)
    .map((x) => ({ kind: 'issue', id: x.number, url: x.html_url, state: x.state, updated_at: x.updated_at }));
  const pulls = recent
    .filter((x) => x.pull_request?.merged_at)
    .map((x) => ({
      kind: 'merged_pr',
      id: x.number,
      url: x.html_url,
      state: 'merged',
      updated_at: x.updated_at,
    }));
  const releases = fetch(`repos/${repo}/releases?per_page=100`, 'releases')
    .filter((x) => !x.draft && x.published_at)
    .map((x) => ({
      kind: 'release',
      id: x.id,
      url: x.html_url,
      state: 'published',
      updated_at: x.published_at,
    }));
  const chosen = select([...issues, ...pulls, ...releases], state, now);
  return { repo, base: digest(state ?? null), ...chosen };
}
export function ack(snapshot, state, repo) {
  if (
    snapshot.repo !== repo ||
    snapshot.base !== digest(state ?? null) ||
    !snapshot.next ||
    !Array.isArray(snapshot.items)
  )
    throw new Error('Snapshot is stale or for another repository');
  return snapshot.next;
}
function readState(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
function main(args) {
  const [repo, flag, file, action] = args;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || flag !== '--state' || !file || (action && action !== '--ack'))
    throw new Error('Usage: review.mjs OWNER/REPO --state PATH [--ack]');
  const state = readState(file);
  if (state && state.repo !== repo) throw new Error('State belongs to another repository');
  if (action) {
    const snapshot = JSON.parse(readFileSync(0, 'utf8'));
    const next = { ...ack(snapshot, state, repo), repo };
    mkdirSync(dirname(resolve(file)), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, file);
    return;
  }
  const fetch = (endpoint, kind) => {
    const projection =
      kind === 'issues'
        ? '.[] | {number,html_url,state,updated_at,pull_request:(if .pull_request then {merged_at:.pull_request.merged_at} else null end)}'
        : '.[] | {id,html_url,draft,published_at}';
    const output = execFileSync(
      'gh',
      ['api', '--method', 'GET', '--paginate', '--jq', projection, endpoint],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    );
    return output
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  };
  process.stdout.write(JSON.stringify(collect(repo, state, new Date().toISOString(), fetch)) + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }

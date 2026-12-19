import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const states = new Set(['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix']);

export function plan(issue, event, action, actor) {
  if (!issue || issue.pull_request || issue.state !== 'open' || issue.user?.type === 'Bot') return [];
  const labels = new Set(
    (issue.labels || []).map((label) => (typeof label === 'string' ? label : label.name)),
  );
  const state = [...labels].filter((label) => states.has(label));
  if (state.length > 1) return [];
  if (event === 'issue_comment') {
    if (
      action !== 'created' ||
      actor?.type === 'Bot' ||
      actor?.login !== issue.user?.login ||
      state[0] !== 'needs-info'
    )
      return [];
    return [{ remove: 'needs-info' }, { add: 'needs-triage' }];
  }
  if (event === 'issues' && !['opened', 'reopened', 'edited'].includes(action)) return [];
  if (!['issues', 'schedule', 'workflow_dispatch'].includes(event) || state.length) return [];
  const result = [];
  if (!labels.has('bug') && !labels.has('enhancement')) {
    if (issue.title.startsWith('Bug: ')) result.push({ add: 'bug' });
    if (issue.title.startsWith('Feature: ')) result.push({ add: 'enhancement' });
  }
  result.push({ add: 'needs-triage' });
  return result;
}

export async function run({ event, payload, request }) {
  let issues;
  if (event === 'schedule' || event === 'workflow_dispatch') {
    issues = [];
    for (let page = 1; ; page++) {
      const batch = await request('GET', `/issues?state=open&per_page=100&page=${page}`);
      issues.push(...batch);
      if (batch.length < 100) break;
    }
  } else {
    if (!payload.issue?.number || payload.issue.pull_request) return;
    issues = [await request('GET', `/issues/${payload.issue.number}`)];
  }
  for (const issue of issues) {
    let changes = plan(issue, event, payload.action, payload.comment?.user);
    if (
      ['schedule', 'workflow_dispatch', 'issue_comment'].includes(event) &&
      (issue.labels || []).some((l) => l.name === 'needs-info') &&
      !issue.pull_request &&
      issue.state === 'open' &&
      issue.user?.type !== 'Bot'
    ) {
      const timeline = [];
      for (let page = 1; ; page++) {
        const batch = await request('GET', `/issues/${issue.number}/timeline?per_page=100&page=${page}`);
        timeline.push(...batch);
        if (batch.length < 100) break;
      }
      const waiting = timeline
        .filter((item) => item.event === 'labeled' && item.label?.name === 'needs-info')
        .at(-1);
      const reply = timeline
        .filter(
          (item) =>
            item.event === 'commented' &&
            item.user?.login === issue.user?.login &&
            item.user?.type !== 'Bot' &&
            waiting &&
            item.created_at > waiting.created_at,
        )
        .at(-1);
      changes = [];
      if (reply && (event !== 'issue_comment' || reply.id === payload.comment?.id)) {
        const latest = await request('GET', `/issues/${issue.number}`);
        changes = plan(latest, 'issue_comment', 'created', reply.user);
      }
    }
    for (const change of changes) {
      if (change.add) await request('POST', `/issues/${issue.number}/labels`, { labels: [change.add] });
      if (change.remove)
        await request('DELETE', `/issues/${issue.number}/labels/${encodeURIComponent(change.remove)}`);
    }
  }
}

async function main() {
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');
  if (!owner || !repo || !process.env.GITHUB_TOKEN) throw new Error('Missing GitHub configuration');
  const payload = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const root = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const request = async (method, path, body) => {
    const response = await fetch(root + path, {
      method,
      headers: {
        authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`GitHub API ${method} ${path}: ${response.status}`);
    return response.status === 204 ? null : response.json();
  };
  await run({ event: process.env.GITHUB_EVENT_NAME, payload, request });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });

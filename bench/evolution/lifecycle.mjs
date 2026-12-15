import { pathToFileURL } from 'node:url';

export function classify(event) {
  if (!event || !event.runId || !event.harness || !['failed', 'succeeded'].includes(event.outcome)) return 'abstain';
  if ((event.phase != null && event.phase !== 'submitted') || event.discovery === 'ambiguous' || event.discovery === 'denied' || event.authorized === false || event.feedback === 'uncertain') return 'abstain';
  if (event.discovery === 'missed') return 'discovery';
  if (event.feedback === 'correction' && event.correctionId && event.skill && event.revision && event.validated === true) return 'revision';
  if (event.outcome === 'failed' && event.skill) return 'execution';
  if (event.outcome === 'failed' && !event.skill && event.absenceVerified === true) return 'missing';
  if (event.outcome === 'succeeded' && event.skill) return 'reuse';
  if (event.outcome === 'succeeded' && !event.skill && event.workflowName && event.validated === true) return 'capability';
  return 'abstain';
}

export function evidence(events) {
  const grouped = new Map();
  for (const event of events) {
    const kind = classify(event);
    if (kind === 'abstain') continue;
    const key = JSON.stringify([event.harness, event.agent ?? null, event.skill ?? null, event.revision ?? null, event.workflowName ?? null, event.correctionId ?? null, kind]);
    const row = grouped.get(key) ?? { kind, skill: event.skill, revision: event.revision, workflowName: event.workflowName, harness: event.harness, agent: event.agent ?? null, runs: new Set(), eligible: true };
    if (kind === 'capability') row.eligible &&= event.authorized === true && event.absenceVerified === true && event.knownEquivalent === false;
    row.runs.add(event.runId);
    grouped.set(key, row);
  }
  return [...grouped.values()].map(({ runs, ...row }) => ({ ...row, evidenceRuns: runs.size }));
}

export function propose(events, inventory, { minimumCorrections = 2, minimumCapabilityReports = 3 } = {}) {
  const rows = evidence(events);
  const proposals = [];
  for (const row of rows) {
    if (row.kind === 'revision' && row.evidenceRuns >= minimumCorrections) {
      const matches = inventory.filter(item => item.name === row.skill && item.harness === row.harness && (item.agent ?? null) === row.agent);
      const competing = rows.some(other => other !== row && other.kind === 'revision' && other.harness === row.harness && other.agent === row.agent && other.skill === row.skill && other.revision === row.revision);
      if (matches.length !== 1 || competing || matches[0].revision !== row.revision) continue;
      const owned = matches[0];
      if (owned?.authorized === true && owned.owned === true && owned.validated === true) {
        proposals.push({ action: 'revise', skill: row.skill, revision: row.revision, harness: row.harness, agent: row.agent, evidenceRuns: row.evidenceRuns });
      }
    }
    if (row.kind === 'capability' && row.evidenceRuns >= minimumCapabilityReports && row.eligible) {
      const equivalent = inventory.some(item => item.harness === row.harness && (item.agent ?? null) === row.agent && (item.name === row.workflowName || (item.capabilities ?? []).includes(row.workflowName)));
      if (!equivalent) proposals.push({ action: 'create', skill: row.workflowName, revision: null, harness: row.harness, agent: row.agent, evidenceRuns: row.evidenceRuns });
    }
  }
  return proposals;
}

function fixtures() {
  const events = [];
  const add = (runId, skill, revision, outcome, extra = {}) => events.push({ runId, harness: 'codex', agent: 'main', skill, revision, outcome, ...extra });
  for (let i = 0; i < 8; i++) add('repeat-' + i, 'deploy-service', 'r1', 'succeeded');
  add('correction-1', 'deploy-service', 'r1', 'failed', { feedback: 'correction', correctionId: 'rule-v2', validated: true });
  add('correction-2', 'deploy-service', 'r1', 'failed', { feedback: 'correction', correctionId: 'rule-v2', validated: true });
  for (let i = 0; i < 5; i++) add('one-off-' + i, 'format-csv', 'r1', 'succeeded');
  for (let i = 0; i < 3; i++) add('discover-' + i, 'unknown', 'r1', 'failed', { discovery: 'missed' });
  for (let i = 0; i < 4; i++) add('missing-' + i, null, null, 'failed', { absenceVerified: true });
  add('ambiguous', 'deploy-service', 'r1', 'succeeded', { feedback: 'uncertain' });
  return events;
}

export function comparePolicies() {
  const events = fixtures();
  const inventory = [{ name: 'deploy-service', harness: 'codex', agent: 'main', revision: 'r1', authorized: true, owned: true, validated: true }];
  const counts = new Map();
  for (const event of events) if (event.skill && event.outcome === 'succeeded') counts.set(event.skill, (counts.get(event.skill) ?? 0) + 1);
  const frequency = [...counts].filter(([, count]) => count >= 5).map(([skill]) => ({ skill, action: 'create-or-promote' }));
  const countsByClassification = Object.fromEntries(['discovery', 'execution', 'missing', 'revision', 'reuse', 'capability', 'abstain'].map(kind => [kind, events.filter(event => classify(event) === kind).length]));
  const classifiedEventCount = events.length - countsByClassification.abstain;
  return {
    events: events.length,
    countsByClassification,
    classifiedEventCount,
    frequency,
    gated: propose(events, inventory),
    labels: { expectedRevision: ['deploy-service'], expectedCreate: [], negative: ['format-csv'], ambiguous: ['deploy-service'] },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.stdout.write(JSON.stringify(comparePolicies(), null, 2) + '\n');

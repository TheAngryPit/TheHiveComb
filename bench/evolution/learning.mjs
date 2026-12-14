import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { OwnerVault } from '../../dist/src/vault/skills.js';
import { loadSuite, shippedSuiteDir } from '../../dist/src/bench/suite.js';
import { rankedHistoryRows } from '../../dist/src/bench/usage-history.js';
import { skillScores } from '../../dist/src/gateway/usage-scores.js';

const DAY = 86_400_000;
const ORIGIN = Date.UTC(2026, 0, 1);
const CHECKPOINTS = [0, 7, 14, 21, 30];
const HARNESS = 'offline-learning-simulation';
const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 32);

function metrics(vault, tasks, usage) {
  const result = { targetTasks: 0, targetTop1: 0, targetTop5: 0, noSkillTasks: 0, noSkillWithCandidate: 0 };
  for (const task of tasks) {
    const candidates = vault.search(task.prompt, 5, undefined, usage).candidates;
    if (task.target === null) {
      result.noSkillTasks++;
      if (candidates.length) result.noSkillWithCandidate++;
      continue;
    }
    result.targetTasks++;
    if (candidates[0]?.name === task.target) result.targetTop1++;
    if (candidates.some(candidate => candidate.name === task.target)) result.targetTop5++;
  }
  return result;
}

async function rankAt(rows, asOf, revisedSkill, revisionAt, revisionHash, useRevisionFilter) {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE skill_use(at INTEGER NOT NULL, folder TEXT NOT NULL, op TEXT NOT NULL, harness TEXT, agent TEXT, hash TEXT NOT NULL)');
    const insert = db.prepare("INSERT INTO skill_use(at, folder, op, harness, agent, hash) VALUES (?, ?, 'load', ?, NULL, ?)");
    for (const row of rows) {
      const at = ORIGIN + 30 * DAY - row.agoMs;
      if (at > asOf) continue;
      if (useRevisionFilter && row.folder === revisedSkill && at < revisionAt) continue;
      insert.run(at, row.folder, HARNESS, row.folder === revisedSkill && at >= revisionAt ? revisionHash : row.hash);
    }
    return await skillScores(db, { nowMs: asOf, harness: HARNESS, agentColumn: true });
  } finally {
    db.close();
  }
}

/**
 * Deterministic 30-day simulation. It reuses the benchmark's dev-only seeded load history and
 * the real vault search and production usage-score functions. Holdout tasks are read only for
 * retrieval measurement. No model or harness is called, and search candidates do not prove use.
 */
export async function simulate() {
  const suite = await loadSuite(shippedSuiteDir('v2'));
  const vault = new OwnerVault(`${suite.dir}/skills`);
  await vault.refresh(true);
  const trainingTargets = new Set(suite.tasks.filter(task => task.split === 'dev' && task.target !== null).map(task => task.target));
  const heldout = suite.tasks.filter(task => task.split === 'test');
  const rows = rankedHistoryRows(suite);
  const anyTarget = new Set(suite.tasks.filter(task => task.target !== null).map(task => task.target));
  const background = new Set(suite.skills.map(skill => skill.name).filter(name => !anyTarget.has(name)));
  if (rows.some(row => !trainingTargets.has(row.folder) && !background.has(row.folder))) throw new Error('non_dev_history_row');
  const revisionCandidates = [...trainingTargets].sort();
  const revisionSkill = revisionCandidates[0] ?? null;
  const revisionAt = ORIGIN + 15 * DAY;
  const revisionHash = revisionSkill ? digest(`simulated revised SKILL.md for ${revisionSkill}`) : null;
  const snapshots = [];
  for (const day of CHECKPOINTS) {
    const asOf = ORIGIN + day * DAY;
    const [allHistory, revisionAware] = await Promise.all([
      rankAt(rows, asOf, revisionSkill, revisionAt, revisionHash, false),
      rankAt(rows, asOf, revisionSkill, revisionAt, revisionHash, day >= 15),
    ]);
    snapshots.push({
      day,
      noHistory: metrics(vault, heldout, undefined),
      devHistory: metrics(vault, heldout, allHistory),
      revisionAware: metrics(vault, heldout, revisionAware),
      revision: day >= 15 ? {
        skill: revisionSkill,
        priorVersionLoadsIgnored: rows.filter(row => row.folder === revisionSkill && ORIGIN + 30 * DAY - row.agoMs < revisionAt).length,
        scoreIncludingOldRevision: Number((allHistory.get(revisionSkill) ?? 0).toFixed(4)),
        scoreCurrentRevisionOnly: Number((revisionAware.get(revisionSkill) ?? 0).toFixed(4)),
      } : null,
    });
  }
  return {
    schema: 'thehivecomb.learning-simulation.v1',
    method: 'deterministic offline simulation using real vault retrieval and usage-score functions',
    suite: suite.name,
    holdoutTasks: heldout.length,
    devTrainingTargets: trainingTargets.size,
    historyRows: rows.length,
    revisionChangeDay: 15,
    snapshots,
    limitations: [
      'No model, harness, Executor, Jev, pre-roll or ASR ran in this simulation.',
      'A top-five candidate is retrieval evidence only, not skill activation or task success.',
      'Simulated revision filtering is a comparison policy; current production usage scoring does not filter historical rows by skill hash.',
      'Pre-registered suite v2 holdout outcomes are reported only as retrieval overlap and no-skill candidate counts.',
    ],
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  simulate().then(result => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)).catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : 'learning_simulation_failed'}\n`);
    process.exitCode = 1;
  });
}

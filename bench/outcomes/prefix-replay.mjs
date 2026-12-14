import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { OwnerVault } from '../../dist/src/vault/skills.js';
import { loadSuite, shippedSuiteDir } from '../../dist/src/bench/suite.js';
import { rankedHistoryRows } from '../../dist/src/bench/usage-history.js';
import { skillScores } from '../../dist/src/gateway/usage-scores.js';

const harness = 'claude-0123456789abcdef';
const suite = await loadSuite(shippedSuiteDir('v2'));
const vault = new OwnerVault(join(suite.dir, 'skills'));
await vault.refresh(true);
const db = new DatabaseSync(':memory:');
const nowMs = Date.UTC(2026, 0, 1);
let scores;
try {
  db.exec('CREATE TABLE skill_use(at INTEGER, folder TEXT, op TEXT, harness TEXT, agent TEXT)');
  const record = db.prepare("INSERT INTO skill_use VALUES (?, ?, 'load', ?, NULL)");
  for (const { folder, agoMs } of rankedHistoryRows(suite)) record.run(nowMs - agoMs, folder, harness);
  scores = await skillScores(db, { harness, nowMs, agentColumn: true });
} finally { db.close(); }
const tasks = suite.tasks.filter(t => t.split === 'test');
for (const [mode, usage] of [['lexical', undefined], ['ranked', scores]]) {
  for (const fraction of [0.25, 0.5, 0.75, 1]) {
    const stats = { mode, fraction, positive: 0, top1: 0, top5: 0, negative: 0, negativeWithCandidate: 0, changedLeader: 0 };
    for (const { prompt, target } of tasks) {
      const prefix = prompt.slice(0, Math.ceil(prompt.length * fraction));
      const names = text => vault.search(text, 5, undefined, usage).candidates.map(c => c.name);
      const picks = names(prefix);
      if (target === null) {
        stats.negative++;
        if (picks.length) stats.negativeWithCandidate++;
      } else {
        stats.positive++;
        if (picks[0] === target) stats.top1++;
        if (picks.includes(target)) stats.top5++;
      }
      if (picks[0] !== names(prompt)[0]) stats.changedLeader++;
    }
    console.log(JSON.stringify(stats));
  }
}

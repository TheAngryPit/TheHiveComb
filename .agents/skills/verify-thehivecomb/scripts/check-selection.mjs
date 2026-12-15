#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadSuite, shippedSuiteDir } from '../../../../dist/src/bench/suite.js';
import { OwnerVault } from '../../../../dist/src/vault/skills.js';

const dir = shippedSuiteDir('v2');
const tasks = (await loadSuite(dir)).tasks.filter(t => t.split === 'test');
assert.equal(tasks.length, 81);
const vault = new OwnerVault(join(dir, 'skills'));
await vault.refresh();
for (const order of [0, 1]) {
  const report = { order, correct: 0, wrong: 0, missed: 0, falseHints: 0, quiet: 0, reachable: 0, tokens: 0, ms: 0 };
  for (let start = 0; start < tasks.length; start += 27) {
    const file = join(process.argv[2], 'batch-' + order + '-' + start + '.json');
    const { picks, tokens, ms } = JSON.parse(await readFile(file, 'utf8'));
    assert.ok(Array.isArray(picks) && picks.length === 27);
    assert.ok(Number.isSafeInteger(tokens) && tokens > 0 && Number.isFinite(ms) && ms > 0);
    report.tokens += tokens;
    report.ms += ms;
    for (const [j, pick] of picks.entries()) {
      const { prompt, target } = tasks[start + j];
      const names = vault.search(prompt, 5).candidates.map(c => c.name);
      assert.ok(pick === null || names.includes(pick), 'Unlisted candidate at ' + (start + j));
      if (target === null) report[pick === null ? 'quiet' : 'falseHints']++;
      else {
        if (names.includes(target)) report.reachable++;
        report[pick === target ? 'correct' : pick === null ? 'missed' : 'wrong']++;
      }
    }
  }
  console.log(JSON.stringify(report));
}

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readRecords, recordsFile } from '../src/bench/records.js';
import { bench, flagsFor, jsonLines, machineFor } from './fixtures/bench-machine.js';
import { isRecord } from './fixtures/is-record.js';

test('a record from before hook_fired existed is read, counted by a resume, and reported as not reported by host', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'run');
  const args = ['run', '--host', 'claude', '--arms', 'comb', '--trials', '1', '--tasks', 't1,t6', '--out', out, ...flagsFor(machine)];
  const first = bench(machine, args);
  assert.equal(first.exit, 0, first.stdout + first.stderr);
  const rows = await jsonLines(recordsFile(out));
  assert.equal(rows.length, 2);
  await fs.writeFile(recordsFile(out), rows.map(({ hook_fired: _gone, ...old }) => JSON.stringify(old)).join('\n') + '\n');

  const read = await readRecords(out);
  assert.equal(read.length, 2, 'both old records are read');
  assert.ok(read.every((record) => record.hook_fired === null), 'an absent hook_fired reads as null');

  const resumed = bench(machine, [...args, '--dry-run', '--json']);
  assert.equal(resumed.exit, 0, resumed.stderr);
  const plan: unknown = JSON.parse(resumed.stdout);
  assert.ok(isRecord(plan));
  assert.equal(plan.already_done, 2, 'a resume counts both old trials as done, so none is repeated');

  const report = bench(machine, ['report', out]);
  assert.equal(report.exit, 0, report.stderr);
  assert.match(report.stdout, /not reported by host/);
});

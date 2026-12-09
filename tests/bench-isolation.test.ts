import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { bench, flagsFor, jsonLines, machineFor, type Machine } from './fixtures/bench-machine.js';
import { isRecord } from './fixtures/is-record.js';

type Row = { arm: string; runRoot: string; cwd: string; settings: unknown; argv: string[] };

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent + path.sep);

async function rowsOf(machine: Machine): Promise<Row[]> {
  return (await jsonLines(machine.envLog)).map((row) => {
    const home = String(row.home);
    return {
      arm: path.basename(path.dirname(home)), runRoot: path.dirname(path.dirname(home)), cwd: String(row.cwd),
      settings: typeof row.settings === 'string' ? JSON.parse(row.settings) : null, argv: Array.isArray(row.argv) ? row.argv.map(String) : [],
    };
  });
}

const denyOf = (settings: unknown): string[] => (isRecord(settings) && isRecord(settings.permissions) && Array.isArray(settings.permissions.deny) ? settings.permissions.deny.map(String) : []);

const areas = ['home', 'work', 'vault', 'gateway'];

test('a Claude arm is denied the files of every other arm, and its own settings name none of its own', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'deny');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,native-index,comb,comb-hook', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const rows = await rowsOf(machine);
  const arms = [...new Set(rows.map((row) => row.arm))].sort();
  assert.deepEqual(arms, ['comb', 'comb-hook', 'native', 'native-index']);
  assert.equal(new Set(rows.map((row) => row.runRoot)).size, 1, 'one run root holds every arm');
  assert.equal(rows.filter((row) => row.arm === 'native').length, 2, 'the canary and the trial both run under the deny rules');
  for (const row of rows) {
    const deny = denyOf(row.settings);
    for (const other of arms.filter((arm) => arm !== row.arm)) {
      for (const area of areas) assert.ok(deny.includes(`Read(/${path.join(row.runRoot, other, area)}/**)`), `${row.arm} should be denied ${other}/${area}: ${deny.join(' | ')}`);
    }
    assert.ok(deny.every((rule) => !rule.includes(`${path.join(row.runRoot, row.arm)}${path.sep}`)), `${row.arm} names its own files in ${deny.join(' | ')}`);
    assert.ok(deny.every((rule) => /^Read\(\/\/.+\/\*\*\)$/.test(rule)), deny.join(' | '));
  }
});

test('every trial and canary gets a new empty work folder in its arm, removed when it ends, so no two share a cwd', async (t) => {
  const machine = await machineFor(t);
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '2', '--tasks', 't1,t6', '--out', path.join(machine.scratch, 'fresh'), ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const log = await jsonLines(machine.envLog);
  assert.equal(log.length, 10, 'two canaries and eight trials');
  const cwds = log.map((row) => String(row.cwd));
  assert.equal(new Set(cwds).size, cwds.length, `a cwd was reused: ${cwds.join(' | ')}`);
  for (const row of log) {
    const home = String(row.home);
    const arm = path.basename(path.dirname(home));
    assert.equal(path.dirname(String(row.cwd)), path.join(path.dirname(path.dirname(home)), arm, 'work'), 'each work folder sits directly in its arm work area');
    assert.deepEqual(row.cwdEntries, [], 'the work folder starts empty');
    assert.equal(Array.isArray(row.siblings) ? row.siblings.length : -1, 1, 'the previous trial work folder is already gone');
  }
});

test('each arm runs inside its own area of the run root, and Codex arms keep their read-only sandbox', async (t) => {
  const machine = await machineFor(t);
  const claudeRun = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '1', '--tasks', 't1', '--out', path.join(machine.scratch, 'area'), ...flagsFor(machine)]);
  assert.equal(claudeRun.exit, 0, claudeRun.stdout + claudeRun.stderr);
  for (const row of await rowsOf(machine)) assert.ok(inside(row.cwd, path.join(row.runRoot, row.arm, 'work')), `${row.arm} runs in ${row.cwd}`);
  const codexMachine = await machineFor(t);
  const codexRun = bench(codexMachine, ['run', '--host', 'codex', '--model', 'stand-in', '--arms', 'native,comb', '--trials', '1', '--tasks', 't1', '--out', path.join(codexMachine.scratch, 'codex'), ...flagsFor(codexMachine)]);
  assert.equal(codexRun.exit, 0, codexRun.stdout + codexRun.stderr);
  const codexRows = await rowsOf(codexMachine);
  assert.ok(codexRows.length >= 4);
  for (const row of codexRows) {
    assert.equal(row.argv[row.argv.indexOf('--sandbox') + 1], 'read-only', row.arm);
    assert.ok(inside(row.cwd, path.join(row.runRoot, row.arm, 'work')), `${row.arm} runs in ${row.cwd}`);
  }
});

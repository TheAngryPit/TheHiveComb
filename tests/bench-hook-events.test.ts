import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { trialCommand } from '../src/bench/hosts.js';
import { parseTranscript } from '../src/bench/transcript.js';
import { isRecord } from './fixtures/is-record.js';
import { armRow, bench, flagsFor, jsonLines, machineFor, reportJson } from './fixtures/bench-machine.js';

const hookEvents = [
  { type: 'system', subtype: 'hook_started', hook_id: 'h1', hook_name: 'UserPromptSubmit', hook_event: 'UserPromptSubmit' },
  { type: 'system', subtype: 'hook_response', hook_id: 'h1', hook_name: 'UserPromptSubmit', hook_event: 'UserPromptSubmit', output: 'Skill hint: tide-chart', exit_code: 0, outcome: 'success' },
];
const result = { type: 'result', subtype: 'success', is_error: false, result: 'done' };
const stream = (...rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join('\n');

test('Claude trials ask the host to put hook events in the stream, Codex trials do not', () => {
  const options = { model: null, workDir: '/x', mcpServers: [], maxTurns: 8 };
  assert.ok(trialCommand('claude', 'p', options).args.includes('--include-hook-events'));
  const args = trialCommand('codex', 'p', options).args;
  assert.ok(!args.includes('--include-hook-events'));
  assert.ok(args.some((arg, i) => arg === '--disable' && args[i + 1] === 'apps'));
});

test('hook_fired is true when the stream shows a hook ran, false when a Claude stream shows none, null on Codex', () => {
  assert.equal(parseTranscript('claude', stream(...hookEvents, result)).hookFired, true);
  assert.equal(parseTranscript('claude', stream(hookEvents[0], result)).hookFired, true);
  assert.equal(parseTranscript('claude', stream(result)).hookFired, false);
  assert.equal(parseTranscript('codex', stream({ type: 'turn.completed', usage: {} })).hookFired, null);
});

test('the injected hook text is not counted as something a tool returned', () => {
  const parsed = parseTranscript('claude', stream(...hookEvents, result));
  assert.deepEqual(parsed.outputs, []);
});

test('a run records hook_fired per trial and the report counts it per arm', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'run');
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb,comb-hook', '--trials', '1', '--tasks', 't1,t2', '--out', out, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(records.length, 6);
  for (const row of records) assert.equal(row.hook_fired, row.arm === 'comb-hook', `${row.arm} ${row.task}`);
  const transcript = await fs.readFile(path.join(out, 'transcripts', 'comb-hook', 't1.1.jsonl'), 'utf8');
  assert.match(transcript, /"subtype":"hook_started"/);
  const body = reportJson(machine, out);
  assert.deepEqual(armRow(body, 'comb-hook').hook_fired, { fired: 2, trials: 2 });
  assert.deepEqual(armRow(body, 'comb').hook_fired, { fired: 0, trials: 2 });
  const markdown = await fs.readFile(path.join(out, 'report.md'), 'utf8');
  assert.match(markdown, /Hook fired/);
  assert.match(markdown, /\| comb-hook \|.*\| 2\/2 \|/);
});

test('on a host with no hook events the report says so instead of counting zero', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'codex');
  const run = bench(machine, ['run', '--host', 'codex', '--model', 'stand-in', '--arms', 'native', '--trials', '1', '--tasks', 't1', '--out', out, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  assert.equal(records[0]?.hook_fired, null);
  const row = armRow(reportJson(machine, out), 'native');
  assert.equal(row.hook_fired, null);
  assert.ok(isRecord(row));
});

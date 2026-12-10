import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { classifyEnding } from '../src/bench/outcome.js';
import { parseTranscript } from '../src/bench/transcript.js';
import { armRow, bench, flagsFor, jsonLines, machineFor, reportJson, type Machine } from './fixtures/bench-machine.js';
import { isRecord } from './fixtures/is-record.js';

const stream = (events: unknown[]) => events.map((event) => JSON.stringify(event)).join('\n');

const endingOf = (host: 'claude' | 'codex', events: unknown[], expectedMcp: string[]) =>
  classifyEnding({ timedOut: false, timeoutSeconds: 60, durationMs: 5000, minTurnMs: 1000, exit: 0, stderr: '', parsed: parseTranscript(host, stream(events)), expectedMcp });

const codexSearch = { id: 'i0', type: 'mcp_tool_call', server: 'theangry-skills', tool: 'search', status: 'completed', result: { content: [{ type: 'text', text: '{"candidates":[]}' }] } };

const codexTrial = (failed: unknown) => [
  { type: 'thread.started', thread_id: 'stand-in' },
  { type: 'item.completed', item: codexSearch },
  { type: 'item.completed', item: failed },
  { type: 'item.completed', item: { id: 'last', type: 'agent_message', text: 'done' } },
  { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } },
];

test('a Codex call to the skill source that fails after a good canary is an infrastructure error, not a clean miss', () => {
  const lost = endingOf('codex', codexTrial({ id: 'i1', type: 'mcp_tool_call', server: 'theangry-skills', tool: 'load', status: 'failed', error: { message: 'MCP server disconnected' } }), ['theangry-skills']);
  assert.equal(lost.errorClass, 'infrastructure');
  assert.match(String(lost.error), /theangry-skills.*load/);
  assert.match(String(lost.error), /disconnected/);
  const errorOnly = endingOf('codex', codexTrial({ id: 'i1', type: 'mcp_tool_call', server: 'theangry-skills', tool: 'load', error: { message: 'transport closed' } }), ['theangry-skills']);
  assert.equal(errorOnly.errorClass, 'infrastructure');
  const statusOnly = endingOf('codex', codexTrial({ id: 'i1', type: 'mcp_tool_call', server: 'theangry-skills', tool: 'load', status: 'failed' }), ['theangry-skills']);
  assert.equal(statusOnly.errorClass, 'infrastructure');
});

test('a Codex call that fails somewhere other than the skill source stays a normal trial', () => {
  const shell = endingOf('codex', codexTrial({ id: 'i1', type: 'command_execution', command: 'false', aggregated_output: '', exit_code: 1, status: 'failed' }), ['theangry-skills']);
  assert.deepEqual(shell, { error: null, errorClass: null });
  const elsewhere = endingOf('codex', codexTrial({ id: 'i1', type: 'mcp_tool_call', server: 'other-server', tool: 'lookup', status: 'failed', error: { message: 'nope' } }), ['theangry-skills']);
  assert.deepEqual(elsewhere, { error: null, errorClass: null });
  const native = endingOf('codex', codexTrial({ id: 'i1', type: 'command_execution', command: 'cat missing', aggregated_output: 'no such file', exit_code: 1, status: 'failed' }), []);
  assert.deepEqual(native, { error: null, errorClass: null });
});

const claudeTrial = (call: string, isError: boolean) => [
  { type: 'system', subtype: 'init', model: 'stand-in-model', mcp_servers: [{ name: 'theangry-skills', status: 'connected' }] },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a1', name: call, input: {} }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a1', content: [{ type: 'text', text: 'MCP server disconnected' }], ...(isError ? { is_error: true } : {}) }] } },
  { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } },
  { type: 'result', subtype: 'success', is_error: false, result: 'done' },
];

test('a Claude tool_result flagged as an error from the skill source is an infrastructure error; one from Bash is not', () => {
  const lost = endingOf('claude', claudeTrial('mcp__theangry-skills__load', true), ['theangry-skills']);
  assert.equal(lost.errorClass, 'infrastructure');
  assert.match(String(lost.error), /theangry-skills.*load/);
  const fine = endingOf('claude', claudeTrial('mcp__theangry-skills__load', false), ['theangry-skills']);
  assert.deepEqual(fine, { error: null, errorClass: null });
  const shell = endingOf('claude', claudeTrial('Bash', true), ['theangry-skills']);
  assert.deepEqual(shell, { error: null, errorClass: null });
});

test('a trial whose skill source failed mid-run is recorded as infrastructure, left out of the rates, and redone by --retry-errors', async (t) => {
  const machine = await machineFor(t);
  const out = path.join(machine.scratch, 'source-fails');
  const args = ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '1', '--tasks', 't1,t2', '--out', out, ...flagsFor(machine)];
  const run = bench(machine, args, { FAKE_AGENT_MODE: 'vault-fails' });
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const records = await jsonLines(path.join(out, 'records.jsonl'));
  const comb = records.filter((row) => row.arm === 'comb');
  assert.equal(comb.length, 2);
  for (const row of comb) { assert.equal(row.error_class, 'infrastructure'); assert.match(String(row.error), /theangry-skills.*load/); assert.equal(row.miss_cause, null); }
  assert.ok(records.filter((row) => row.arm === 'native').every((row) => row.error === null));
  const body = reportJson(machine, out);
  assert.equal(armRow(body, 'comb').infrastructure_errors, 2);
  assert.deepEqual(body.differences, []);
  const manifest: unknown = JSON.parse(await fs.readFile(path.join(out, 'run.json'), 'utf8'));
  assert.ok(isRecord(manifest) && manifest.finished_at === null);

  const redo = bench(machine, [...args, '--retry-errors']);
  assert.equal(redo.exit, 0, redo.stdout + redo.stderr);
  const latest = new Map((await jsonLines(path.join(out, 'records.jsonl'))).map((row) => [`${row.arm}/${row.task}`, row]));
  assert.ok([...latest.values()].every((row) => row.error === null && row.error_class === null));
});

const mixedModels = async (machine: Machine, name: string, rewrite: (row: Record<string, unknown>) => Record<string, unknown>) => {
  const out = path.join(machine.scratch, name);
  const run = bench(machine, ['run', '--host', 'claude', '--arms', 'native,comb', '--trials', '2', '--tasks', 't1,t2,t3,t4,t5', '--out', out, ...flagsFor(machine)]);
  assert.equal(run.exit, 0, run.stdout + run.stderr);
  const differences = (body: Record<string, unknown>) => (Array.isArray(body.differences) ? body.differences.map(String) : []);
  assert.ok(differences(reportJson(machine, out)).some((line) => line.startsWith('native beats comb')), 'the control run calls a difference');
  const rows = await jsonLines(path.join(out, 'records.jsonl'));
  await fs.writeFile(path.join(out, 'records.jsonl'), rows.map((row) => JSON.stringify(rewrite(row))).join('\n') + '\n');
  return { out, body: reportJson(machine, out), differences };
};

test('the report calls no difference when one arm ran on more than one model, and says why', async (t) => {
  const machine = await machineFor(t);
  const { out, body, differences } = await mixedModels(machine, 'fallback', (row) => (row.arm === 'comb' && row.task === 't1' && row.trial === 1 ? { ...row, model: 'fallback-model' } : row));
  assert.deepEqual(differences(body), []);
  assert.ok(Array.isArray(body.notes) && body.notes.some((note) => /No difference is called/.test(String(note)) && /more than one model/.test(String(note))));
  const markdown = await fs.readFile(path.join(out, 'report.md'), 'utf8');
  const section = markdown.split('## Differences called')[1]?.split('## What this does not measure')[0] ?? '';
  assert.match(section, /withheld/);
  assert.match(section, /more than one model/);
});

test('the report calls no difference when the arms ran on different models', async (t) => {
  const machine = await machineFor(t);
  const { body, differences } = await mixedModels(machine, 'split-models', (row) => (row.arm === 'comb' ? { ...row, model: 'other-model' } : row));
  assert.deepEqual(differences(body), []);
  assert.ok(Array.isArray(body.notes) && body.notes.some((note) => /No difference is called/.test(String(note)) && /more than one model/.test(String(note))));
});

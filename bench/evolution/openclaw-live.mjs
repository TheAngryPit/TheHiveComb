import { readFile, stat, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const execFile = promisify(execFileCallback);
const spec = JSON.parse(await readFile(new URL('./openclaw-smoke-v1.json', import.meta.url), 'utf8'));
const gateway = join(homedir(), '.theangryskills', 'gateway');

export function assess(test, rows, sessions, key, finished, activations, response, durationMs, harness) {
  const hash = createHash('sha256').update(test.prompt.trim().slice(0, 4000)).digest('hex');
  const decisions = rows.filter(r => r.harness === harness && r.prompt_sha256 === hash);
  if (decisions.length !== 1 || !['preload', 'no'].includes(decisions[0].decision)) throw Error('decision evidence incomplete or ambiguous');
  const decision = decisions[0];
  const reasons = ['preload', 'no_fit', 'undecided_fit', 'undecided_pick', 'incomplete_answer', 'no_skills', 'too_many_skills', 'no_shortlist_match', 'ambiguous_shortlist', 'already_seen', 'already_preloaded'];
  if (!Number.isFinite(decision.ms) || decision.ms < 0 || !reasons.includes(decision.why)) throw Error('decision details incomplete');
  if ((decision.decision === 'preload' && typeof decision.skill !== 'string') || (decision.decision === 'no' && decision.skill !== null)) throw Error('invalid decision');
  const matches = sessions.filter(s => s.key === key && typeof s.sessionId === 'string' && s.sessionId);
  if (matches.length !== 1) throw Error('session evidence incomplete or ambiguous');
  const runs = finished.filter(f => f.session_id === matches[0].sessionId && f.host === 'openclaw' && f.harness === harness);
  if (runs.length !== 1 || !runs[0].run_id) throw Error('run evidence incomplete or ambiguous');
  const receipts = activations.filter(a => a.session_id === runs[0].session_id && a.run_id === runs[0].run_id && a.host === 'openclaw' && a.harness === harness);
  const delivered = decision.decision === 'preload' ? receipts.filter(a => a.skill_id === decision.skill && a.activation_source === 'preload' && a.delivered === 1) : [];
  if (decision.decision === 'preload' && receipts.filter(a => a.activation_source === 'preload' && a.delivered === 1).length !== 1) throw Error('extra or missing delivery evidence');
  if (decision.decision === 'preload' && delivered.length !== 1) throw Error('delivery evidence incomplete or ambiguous');
  if (decision.decision === 'no' && receipts.some(a => a.activation_source === 'preload' && a.delivered === 1)) throw Error('unexpected delivery evidence');
  const result = response?.result ?? response;
  const run = runs[0];
  const meta = result?.meta?.agentMeta;
  for (const record of [response, result, meta, decision]) {
    if (!record) continue;
    for (const name of ['sessionId', 'session_id']) {
      if (name in record && record[name] !== run.session_id) throw Error('session mismatch');
    }
    for (const name of ['runId', 'run_id']) {
      if (name in record && record[name] !== run.run_id) throw Error('run mismatch');
    }
  }
  const correlated = Boolean(decision.run_id || decision.runId || decision.sessionId || decision.session_id);
  const usage = meta?.usage;
  if (response?.status !== 'ok' || !usage || typeof usage !== 'object' || (!Number.isFinite(durationMs) || durationMs <= 0)) throw Error('response evidence incomplete');
  const model = result?.meta?.agentMeta?.model;
  if (typeof model !== 'string' || !/^[a-zA-Z0-9._/-]{1,120}$/.test(model)) throw Error('model evidence incomplete');
  const safeUsage = Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite', 'total', 'inputTokens', 'outputTokens', 'totalTokens'].filter(k => Number.isFinite(usage[k])).map(k => [k, usage[k]]));
  if (!Object.keys(safeUsage).length) throw Error('usage evidence incomplete');
  return { case: test.id, expected: test.expected, selection: decision.skill === null ? null : decision.skill === test.expected ? test.expected : 'other', decision_binding: correlated ? 'identifier' : 'prompt_window', selection_matches: decision.skill === test.expected && decision.why === (test.expected ? 'preload' : 'no_fit'), delivery: decision.decision === 'preload' ? 'confirmed' : 'not_selected', application: 'unknown', gateway_ms: decision.ms, gateway_why: decision.why, model, duration_ms: durationMs, usage: safeUsage, usage_source: 'openclaw_agent_meta', usage_coverage: 'unknown' };
}

async function run() {
  if (process.argv.slice(2).length === 0) { console.log(JSON.stringify({ mode: 'dry', cases: spec.cases.map(({id, expected}) => ({id, expected})) }, null, 2)); return; }
  if (process.argv.slice(2).join(' ') !== '--live') throw Error('usage: node bench/evolution/openclaw-live.mjs [--live]');
  const install = JSON.parse(await readFile(join(gateway, 'installs', 'openclaw.json'), 'utf8'));
  const harness = install.harness_id;
  if (install.state !== 'installed' || install.target !== 'openclaw' || typeof harness !== 'string' || !/^openclaw-[0-9a-f]{16}$/.test(harness)) throw Error('installed harness unavailable');
  const version = (await execFile('openclaw', ['--version'])).stdout.trim();
  if (!/^[a-zA-Z0-9.()+ -]{1,100}$/.test(version)) throw Error('version unavailable');
  const results = [];
  for (const test of spec.cases) {
    const ledger = join(gateway, 'preload.jsonl');
    const before = await stat(ledger);
    const key = `agent:main:comb-bench-${randomUUID()}`;
    const start = performance.now();
    const command = await execFile('openclaw', ['agent', '--session-key', key, '--message', test.prompt, '--timeout', '95', '--json'], { timeout: 125000, maxBuffer: 8 * 1024 * 1024 });
    const duration = Math.round(performance.now() - start);
    const handle = await open(ledger, 'r');
    let rows;
    try {
      const after = await handle.stat();
      if (before.ino !== after.ino || after.size < before.size) throw Error('ledger changed');
      const data = Buffer.alloc(after.size - before.size);
      const { bytesRead } = await handle.read(data, 0, data.length, before.size);
      if (bytesRead !== data.length || (data.length && data.at(-1) !== 10)) throw Error('incomplete ledger');
      rows = data.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
    } finally { await handle.close(); }
    const sessions = JSON.parse((await execFile('openclaw', ['sessions', '--agent', 'main', '--active', '45', '--json'])).stdout).sessions;
    if (!Array.isArray(sessions)) throw Error('session evidence unavailable');
    const session = sessions.filter(s => s.key === key);
    if (session.length !== 1 || !session[0].sessionId) throw Error('session evidence incomplete or ambiguous');
    const db = new DatabaseSync(join(gateway, 'usage.sqlite'), { readOnly: true });
    let finished, activations;
    try {
      finished = db.prepare("SELECT session_id, run_id, host, harness FROM run_finished WHERE session_id = ? AND host = 'openclaw' AND harness = ?").all(session[0].sessionId, harness);
      activations = db.prepare("SELECT a.session_id, a.run_id, a.host, a.harness, a.skill_id, a.activation_source, a.delivered FROM skill_activation a JOIN run_finished f ON f.session_id = a.session_id AND f.run_id = a.run_id AND f.host = a.host AND f.harness = a.harness WHERE f.session_id = ? AND f.host = 'openclaw' AND f.harness = ?").all(session[0].sessionId, harness);
    } finally { db.close(); }
    results.push(assess(test, rows, sessions, key, finished, activations, JSON.parse(command.stdout), duration, harness));
  }
  console.log(JSON.stringify({ mode: 'live', version: 1, cli_version: version, results }, null, 2));
  if (results.some(r => !r.selection_matches)) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run().catch(() => { console.error('Smoke test failed: evidence unavailable, incomplete, or ambiguous.'); process.exitCode = 1; });

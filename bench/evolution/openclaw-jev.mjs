import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempDisposable, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGateway } from '../../dist/src/gateway/server.js';
import plugin from '../../integrations/openclaw/index.js';

const args = process.argv.slice(2);
const live = args[0] === '--live' && args[1] === '--key-file' && args.length === 3 && path.isAbsolute(args[2]);
if (args.length && !live) throw Error('Usage: node bench/evolution/openclaw-jev.mjs [--live --key-file /absolute/path]');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
await using workspace = await mkdtempDisposable(path.join(tmpdir(), 'comb-jev-eval-'));
const base = workspace.path;
const vault = path.join(base, 'vault');
const gatewayDir = path.join(base, 'gateway');
const tokenFile = path.join(base, 'harness.token');
const keyFile = live ? args[2] : path.join(base, 'fixture.key');
if (!live) await writeFile(keyFile, 'fixture-key\n', { mode: 0o600 });
for (const [name, description, body] of [
  ['alpha-design', 'Polish landing page typography and layout. Use when the page needs nicer fonts.', 'ALPHA-BODY-CANARY'],
  ['beta-security', 'Audit authentication flows.', 'BETA-BODY-CANARY'],
]) {
  await mkdir(path.join(vault, name), { recursive: true });
  await writeFile(path.join(vault, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n${body}\n`);
}
function cli(args) {
  const child = spawnSync(process.execPath, [path.join(root, 'dist/src/cli.js'), 'v2', 'gateway', ...args, '--json'], { encoding: 'utf8' });
  if (child.status !== 0) throw Error(`Gateway ${args[0]} failed`);
  return JSON.parse(child.stdout);
}
const enrolled = cli(['enroll', '--gateway-dir', gatewayDir, '--mode', 'owner-vault', '--host', 'openclaw', '--vault-root', vault]);
await writeFile(tokenFile, enrolled.token, { mode: 0o600 });
const modelUrl = 'http://127.0.0.1:39191';
for (const action of ['preload', 'hint']) {
  cli([action, '--gateway-dir', gatewayDir, '--action', 'set', '--key-file', keyFile, ...(!live ? ['--base-url', modelUrl] : [])]);
}
let requests = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const target = String(url);
  if ((!live && target.startsWith(modelUrl)) || (live && target.includes('typesafe.ai'))) {
    if (requests >= 12) throw Error('Model request limit reached');
    requests += 1;
    if (live) return originalFetch(url, options);
    const body = JSON.parse(options.body);
    const answers = {};
    const neutral = body.state?.request === 'thanks!';
    for (const [id, question] of Object.entries(body.questions)) {
      if (question.type === 'boolean' || question.type === 'noul') {
        answers[id] = { type: 'noul', noul: id === 'missing_context' ? 0.05 : id === 'is_task' && neutral ? 0.05 : id === 'any_fits' && neutral ? 0.05 : id === 'prose' ? 0.1 : 0.95 };
      } else {
        const choices = Object.keys(question.criteria);
        const choice = choices.includes('alpha-design') ? 'alpha-design' : choices[0];
        answers[id] = { type: 'choice', choice, confidence: 0.9, probabilities: Object.fromEntries(choices.map(k => [k, k === choice ? 0.95 : 0.05 / Math.max(1, choices.length - 1)])) };
      }
    }
    return new Response(JSON.stringify({ answers, usage: { input_tokens: 10, output_tokens: 1 }, model: body.model }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return originalFetch(url, options);
};
let gateway;
try {
  gateway = await startGateway({ gatewayDir, port: 0 });
  const hooks = {};
  const config = { gatewayUrl: `http://127.0.0.1:${gateway.port}/mcp`, tokenFile, vaultRoot: vault, hintSource: 'gateway', preload: true };
  plugin.register({ config: {}, pluginConfig: config, runtime: { skills: { recordUsed: () => true, readUsage: async () => ({ tracked: true, usage: new Map() }) }, agent: { resolveAgentWorkspaceDir: () => '/synthetic' }, decisions: { evaluate: async () => ({ status: 'unavailable' }) } }, logger: { warn: () => {}, info: () => {} }, registerTool: () => {}, on: (name, handler) => { hooks[name] = handler; } });
  const results = [];
  async function run(id, prompt, runId, sessionId) {
    const before = requests;
    const start = performance.now();
    const result = await hooks.before_prompt_build({ prompt, currentUserMessage: prompt, messages: [{ role: 'user', content: prompt }] }, { agentId: 'synthetic', runId, sessionId });
    const text = result?.prependContext ?? '';
    const row = { case: id, duration_ms: Math.round(performance.now() - start), model_requests: requests - before, correct_skill: text.includes('alpha-design'), delivered_body: text.includes('ALPHA-BODY-CANARY'), quiet: !text };
    results.push(row);
    return row;
  }
  const prompt = 'make the landing page fonts nicer';
  const preload = await run('preload', prompt, 'run-1', 'session-1');
  const repeat = await run('repeat', prompt, 'run-1', 'session-1');
  config.preload = false;
  const hint = await run('fresh_hint', prompt, 'run-2', 'session-2');
  const neutral = await run('neutral', 'thanks!', 'run-3', 'session-3');
  config.preload = true;
  const shortcut = await run('shortcut', '$alpha-design', 'run-4', 'session-4');
  const checks = { preload: preload.correct_skill && preload.delivered_body, repeat: repeat.correct_skill && repeat.delivered_body && repeat.model_requests === 0, fresh_hint: hint.correct_skill && !hint.delivered_body, neutral: neutral.quiet, shortcut: shortcut.correct_skill && shortcut.delivered_body && shortcut.model_requests === 0 };
  console.log(JSON.stringify({ mode: live ? 'live' : 'fixture', task_utility: 'unscored', total_model_requests: requests, checks, results }, null, 2));
  assert.ok(Object.values(checks).every(Boolean), 'One or more evaluation checks failed');
} finally {
  globalThis.fetch = originalFetch;
  if (gateway) await gateway.close();
}

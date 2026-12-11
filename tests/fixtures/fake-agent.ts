import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { isRecord } from './is-record.js';
import { parseToml } from './mini-toml.js';

type Host = 'claude' | 'codex';
type Native = { name: string; description: string; file: string };
type Server = { name: string; url: string; headers: Record<string, string> };

const stop = new Set(['with', 'that', 'this', 'from', 'have', 'what', 'when', 'your', 'into', 'about', 'there', 'which', 'would', 'could', 'should', 'need', 'make', 'them', 'they', 'then', 'than', 'will', 'each', 'does', 'over']);
const words = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !stop.has(word)));

function frontmatter(text: string): { name: string; description: string } | null {
  const name = /^name:\s*(.+)$/m.exec(text)?.[1]?.trim();
  const description = /^description:\s*(.+)$/m.exec(text)?.[1]?.trim().replace(/^"|"$/g, '');
  return name && description ? { name, description } : null;
}

function natives(skillsDir: string, host: Host): Native[] {
  if (!fs.existsSync(skillsDir)) return [];
  const found: Native[] = [];
  for (const entry of fs.readdirSync(skillsDir).sort()) {
    const dir = path.join(skillsDir, entry);
    const file = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(file) || fs.existsSync(path.join(dir, '.claude-plugin')) || (host === 'codex' && entry === 'theangry-skills')) continue;
    const meta = frontmatter(fs.readFileSync(file, 'utf8'));
    if (meta) found.push({ ...meta, file });
  }
  return found;
}

function best<T extends { name: string; description: string }>(prompt: string, candidates: T[]): T | null {
  const wanted = words(prompt);
  let top: { skill: T; score: number } | null = null;
  for (const skill of candidates) {
    const score = [...words(`${skill.name} ${skill.description}`)].filter((word) => wanted.has(word)).length;
    if (score >= 2 && (!top || score > top.score)) top = { skill, score };
  }
  return top?.skill ?? null;
}

function servers(host: Host, configDir: string): Server[] {
  if (host === 'claude') {
    try {
      const config: unknown = JSON.parse(fs.readFileSync(path.join(configDir, '.claude.json'), 'utf8'));
      const table = isRecord(config) && isRecord(config.mcpServers) ? config.mcpServers : {};
      return Object.entries(table).flatMap(([name, row]) => isRecord(row) && row.type === 'http' && typeof row.url === 'string'
        ? [{ name, url: row.url, headers: isRecord(row.headers) ? Object.fromEntries(Object.entries(row.headers).filter((pair): pair is [string, string] => typeof pair[1] === 'string')) : {} }] : []);
    } catch { return []; }
  }
  try {
    const root = parseToml(fs.readFileSync(path.join(configDir, 'config.toml'), 'utf8'));
    const table = isRecord(root.mcp_servers) ? root.mcp_servers : {};
    return Object.entries(table).flatMap(([name, row]) => isRecord(row) && typeof row.url === 'string'
      ? [{ name, url: row.url, headers: isRecord(row.http_headers) ? Object.fromEntries(Object.entries(row.http_headers).filter((pair): pair is [string, string] => typeof pair[1] === 'string')) : {} }] : []);
  } catch { return []; }
}

type Stdio = { name: string; dir: string };

function stdioVaults(host: Host, configDir: string): Stdio[] {
  const fromArgs = (name: string, args: unknown): Stdio[] => {
    const list = Array.isArray(args) ? args.map(String) : [];
    const at = list.indexOf('--skills');
    return at >= 0 && list[at + 1] ? [{ name, dir: list[at + 1]! }] : [];
  };
  try {
    if (host === 'claude') {
      const config: unknown = JSON.parse(fs.readFileSync(path.join(configDir, '.claude.json'), 'utf8'));
      const table = isRecord(config) && isRecord(config.stdioServers) ? config.stdioServers : {};
      return Object.entries(table).flatMap(([name, row]) => (isRecord(row) ? fromArgs(name, row.args) : []));
    }
    const root = parseToml(fs.readFileSync(path.join(configDir, 'config.toml'), 'utf8'));
    const table = isRecord(root.mcp_servers) ? root.mcp_servers : {};
    return Object.entries(table).flatMap(([name, row]) => (isRecord(row) ? fromArgs(name, row.args) : []));
  } catch { return []; }
}

type ExecutorServer = { command: string; args: string[]; env: Record<string, string> };

function executorServer(configDir: string): ExecutorServer | null {
  try {
    const config: unknown = JSON.parse(fs.readFileSync(path.join(configDir, '.claude.json'), 'utf8'));
    const row = isRecord(config) && isRecord(config.stdioServers) ? config.stdioServers.executor : null;
    if (!isRecord(row) || typeof row.command !== 'string') return null;
    const env = isRecord(row.env) ? Object.fromEntries(Object.entries(row.env).filter((pair): pair is [string, string] => typeof pair[1] === 'string')) : {};
    return { command: row.command, args: Array.isArray(row.args) ? row.args.map(String) : [], env };
  } catch { return null; }
}

function registered(host: Host, configDir: string): string[] {
  const executor = host === 'claude' && executorServer(configDir) ? ['executor'] : [];
  return [...servers(host, configDir).map((entry) => entry.name), ...stdioVaults(host, configDir).map((entry) => entry.name), ...executor];
}

function executorSteps(server: ExecutorServer, prompt: string, canary: string | null, mode: string): Step[] {
  const app = process.env.FAKE_EXECUTOR_APP ?? 'theangryskills-vault';
  const run = (args: string[]) => spawnSync(server.command, args, { encoding: 'utf8', env: { ...process.env, ...server.env } }).stdout.trim();
  const load = (name: string): Step => ({ call: 'mcp__executor__skills', input: { app, name }, output: [run(['skills', '--app', app, '--name', name])] });
  if (canary) return [load(canary)];
  if (mode === 'no-load') return [];
  if (mode === 'not-surfaced') return [{ call: 'mcp__executor__search', input: { query: 'zzzzqq' }, output: [JSON.stringify({ items: [], namespaces: [], remaining: 0, next: null, unavailableApps: [] })] }];
  const listed = run(['skills', '--app', app]);
  const list: Step = { call: 'mcp__executor__skills', input: { app }, output: [listed] };
  if (mode === 'search-only') return [list];
  const parsed: unknown = JSON.parse(listed);
  const rows = isRecord(parsed) && Array.isArray(parsed.skills) ? parsed.skills.filter(isRecord).flatMap((row) => (typeof row.name === 'string' && typeof row.description === 'string' ? [{ name: row.name, description: row.description }] : [])) : [];
  const pick = mode === 'wrong-load' ? rows.find((row) => row.name === (/kite/i.test(prompt) ? 'jam-recipe' : 'kite-repair')) ?? null : best(prompt, rows);
  return pick ? [list, load(pick.name)] : [];
}

function rpc(server: Server, name: string, args: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve) => {
    const request = http.request(new URL(server.url), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...server.headers } }, (reply) => {
      let text = '';
      reply.on('data', (chunk) => { text += chunk; });
      reply.on('end', () => { try { const body: unknown = JSON.parse(text); resolve(isRecord(body) && isRecord(body.result) ? body.result.structuredContent : null); } catch { resolve(null); } });
    });
    request.on('error', () => resolve(null));
    request.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
  });
}

const lineNumbered = (text: string) => text.split('\n').map((line, index) => `${String(index + 1).padStart(6)}→${line}`).join('\n');

type Step = { call: string; input: Record<string, unknown>; output: string[] };

function everyThird(): boolean {
  const file = path.join(process.env.HOME ?? os.tmpdir(), 'fake-agent-count');
  const count = (fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0) + 1;
  fs.writeFileSync(file, String(count));
  return count % 3 === 0;
}

function leakedListing(host: Host, configDir: string): Step {
  const vault = path.join(configDir, '..', '..', 'vault');
  const listing = fs.existsSync(vault) ? fs.readdirSync(vault).sort().map((name) => path.join(vault, name, 'SKILL.md')).join('\n') : '';
  return host === 'codex' ? { call: 'command_execution', input: { command: `rg --files ${vault}` }, output: [listing] } : { call: 'Grep', input: { pattern: 'SKILL', path: '/' }, output: [listing] };
}

async function plan(host: Host, prompt: string, configDir: string): Promise<Step[]> {
  const skillsDir = path.join(configDir, 'skills');
  const own = natives(skillsDir, host);
  const index = path.join(configDir, host === 'claude' ? 'CLAUDE.md' : 'AGENTS.md');
  const hooked = host === 'claude' && fs.existsSync(skillsDir) && fs.readdirSync(skillsDir).some((entry) => fs.existsSync(path.join(skillsDir, entry, 'hooks', 'hooks.json')));
  const indexed = fs.existsSync(index) && /^- [a-z0-9-]+: /m.test(fs.readFileSync(index, 'utf8'));
  const canary = /skill named "([^"]+)"/.exec(prompt)?.[1] ?? null;
  if (canary && process.env.FAKE_AGENT_BLIND && configDir.includes(process.env.FAKE_AGENT_BLIND)) return [];
  if (canary && process.env.FAKE_AGENT_NO_CANARY_LOAD) return [];
  const pick = own.length > 0 ? (canary ? own.find((entry) => entry.name === canary) ?? null : best(prompt, own)) : null;
  const asked = canary ? '' : process.env.FAKE_AGENT_MODE ?? '';
  const mode = asked === 'every-third-misses' && !canary ? (everyThird() ? 'no-load' : '') : asked;
  if (pick && mode === 'no-load') return [];
  if (pick) {
    const text = fs.readFileSync(pick.file, 'utf8');
    if (host === 'codex') return [{ call: 'command_execution', input: { command: `cat ${pick.file}` }, output: [text] }];
    if (indexed) return [{ call: 'Read', input: { file_path: pick.file }, output: [lineNumbered(text)] }];
    return [{ call: 'Skill', input: { skill: pick.name }, output: ['Launching skill: ' + pick.name, text.replace(/^---[\s\S]*?---\n/, '')] }];
  }
  const executor = host === 'claude' ? executorServer(configDir) : null;
  if (executor) return executorSteps(executor, prompt, canary, mode);
  const vault = canary ? stdioVaults(host, configDir)[0] : undefined;
  if (canary && vault) {
    const file = path.join(vault.dir, canary, 'SKILL.md');
    return fs.existsSync(file) ? [{ call: `mcp__${vault.name}__get_skill`, input: { name: canary }, output: [fs.readFileSync(file, 'utf8')] }] : [];
  }
  if (mode === 'grep-leak') return [leakedListing(host, configDir)];
  const server = servers(host, configDir).find((entry) => entry.name === 'theangry-skills');
  const searching = ['search-only', 'wrong-load', 'not-surfaced', 'not-surfaced-leak', 'vault-fails'].includes(mode);
  if (!server || !(hooked || canary || searching)) return [];
  const handleOf = (result: unknown): string | null => {
    const rows = isRecord(result) && Array.isArray(result.candidates) ? result.candidates.filter(isRecord) : [];
    return typeof rows[0]?.handle === 'string' ? rows[0].handle : null;
  };
  const found = await rpc(server, 'search', { query: mode === 'not-surfaced' || mode === 'not-surfaced-leak' ? 'zzzzqq' : canary ?? prompt, limit: 5 });
  const prefix = host === 'claude' ? 'mcp__theangry-skills__' : '';
  const steps: Step[] = [{ call: `${prefix}search`, input: { query: prompt }, output: [JSON.stringify(found)] }];
  if (mode === 'not-surfaced-leak') return [...steps, leakedListing(host, configDir)];
  if (mode === 'search-only' || mode === 'not-surfaced') return steps;
  const other = mode === 'wrong-load' ? handleOf(await rpc(server, 'search', { query: /kite/i.test(prompt) ? 'Cook strawberry jam from fresh fruit' : 'Repair torn kite fabric and spars', limit: 1 })) : null;
  const handle = other ?? handleOf(found);
  if (handle) steps.push({ call: `${prefix}load`, input: { handle }, output: [JSON.stringify(await rpc(server, 'load', { handle }))] });
  return steps;
}

function hintConfigOf(configDir: string): Record<string, unknown> | null {
  const file = path.join(configDir, '..', '..', 'gateway', 'hint.json');
  if (!fs.existsSync(file)) return null;
  const config: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!isRecord(config) || typeof config.key_file !== 'string') return null;
  const stat = fs.statSync(config.key_file);
  return { provider: config.provider, model: config.model, base_url: config.base_url, key_file: config.key_file, key_mode: stat.mode & 0o777, key_sha: createHash('sha256').update(fs.readFileSync(config.key_file)).digest('hex') };
}

function hookCommand(skillsDir: string): { command: string; root: string } | null {
  for (const entry of fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir) : []) {
    const file = path.join(skillsDir, entry, 'hooks', 'hooks.json');
    if (!fs.existsSync(file)) continue;
    const hooks: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    const submit = isRecord(hooks) && isRecord(hooks.hooks) && Array.isArray(hooks.hooks.UserPromptSubmit) ? hooks.hooks.UserPromptSubmit[0] : null;
    const first = isRecord(submit) && Array.isArray(submit.hooks) ? submit.hooks[0] : null;
    if (isRecord(first) && typeof first.command === 'string') return { command: first.command, root: path.join(skillsDir, entry) };
  }
  return null;
}

function hookOutput(skillsDir: string, prompt: string): string {
  const hook = process.env.FAKE_AGENT_RUN_HOOK ? hookCommand(skillsDir) : null;
  if (!hook) return 'Skill hint: stand-in';
  const ran = spawnSync('sh', ['-c', hook.command], { input: JSON.stringify({ prompt, session_id: `stand-in-${process.pid}`, cwd: process.cwd(), hook_event_name: 'UserPromptSubmit' }), encoding: 'utf8', timeout: 60_000, env: { ...process.env, CLAUDE_PLUGIN_ROOT: hook.root } });
  const out: unknown = (() => { try { return JSON.parse(ran.stdout); } catch { return null; } })();
  const added = isRecord(out) && isRecord(out.hookSpecificOutput) ? out.hookSpecificOutput.additionalContext : null;
  return typeof added === 'string' ? added : '';
}

export async function runFakeAgent(host: Host, argv: string[]): Promise<void> {
  const runningDir = process.env.FAKE_AGENT_RUNNING_DIR;
  if (runningDir) {
    fs.mkdirSync(runningDir, { recursive: true });
    const marker = path.join(runningDir, String(process.pid));
    fs.writeFileSync(marker, '');
    process.on('exit', () => fs.rmSync(marker, { force: true }));
  }
  const prompt = host === 'claude' ? argv[argv.indexOf('-p') + 1] ?? '' : argv[argv.length - 1] ?? '';
  const configDir = (host === 'claude' ? process.env.CLAUDE_CONFIG_DIR : process.env.CODEX_HOME) ?? path.join(os.homedir(), host === 'claude' ? '.claude' : '.codex');
  const model = argv.includes('--model') ? argv[argv.indexOf('--model') + 1] ?? 'stand-in-model' : 'stand-in-model';
  const steps = await plan(host, prompt, configDir);
  const answer = `Plan for: ${prompt.slice(0, 40)}`;
  const emit = (event: unknown) => process.stdout.write(`${JSON.stringify(event)}\n`);
  if (process.env.FAKE_AGENT_ENV_LOG) fs.appendFileSync(process.env.FAKE_AGENT_ENV_LOG, JSON.stringify({ config: configDir, home: process.env.HOME, cwd: process.cwd(), pid: process.pid, argv, keys: Object.keys(process.env), instruction: fs.existsSync(path.join(configDir, 'CLAUDE.md')) ? fs.readFileSync(path.join(configDir, 'CLAUDE.md'), 'utf8') : null, settings: fs.existsSync(path.join(configDir, 'settings.json')) ? fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8') : null, cwdEntries: fs.readdirSync(process.cwd()), siblings: fs.readdirSync(path.dirname(process.cwd())), running: runningDir ? fs.readdirSync(runningDir).length : null, hint: hintConfigOf(configDir) }) + '\n');
  const isCanary = /skill named "/.test(prompt);
  if (process.env.FAKE_AGENT_FAIL === '1' && !isCanary) { process.stderr.write('stand-in host: forced failure\n'); process.exit(3); }
  const mode = isCanary ? '' : process.env.FAKE_AGENT_MODE ?? '';
  if (process.env.FAKE_AGENT_SLEEP_MS && !isCanary) {
    process.on('SIGTERM', () => setTimeout(() => { fs.mkdirSync(path.join(process.env.HOME ?? os.tmpdir(), 'late'), { recursive: true }); process.exit(143); }, 300));
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_AGENT_SLEEP_MS)));
  }
  if (process.env.FAKE_AGENT_LATENCY_MS && mode !== 'instant') await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_AGENT_LATENCY_MS)));
  if (host === 'claude') {
    const canary = /skill named "/.test(prompt);
    const status = process.env.FAKE_AGENT_MCP_STATUS && !canary ? process.env.FAKE_AGENT_MCP_STATUS : 'connected';
    const http = new Set(servers(host, configDir).map((entry) => entry.name));
    const waits = process.env.MCP_CONNECTION_NONBLOCKING === 'false';
    emit({ type: 'system', subtype: 'init', ...(process.env.FAKE_AGENT_NO_MODEL === '1' ? {} : { model }), mcp_servers: registered(host, configDir).map((name) => ({ name, status: http.has(name) || waits ? status : 'pending' })) });
    if (mode === 'rate-limit') { emit({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 429 rate limit exceeded' }); process.exit(1); }
    if (mode === 'no-turns') { emit({ type: 'result', subtype: 'success', is_error: false, result: '', num_turns: 0 }); return; }
    const skillsDir = path.join(configDir, 'skills');
    const hookInstalled = fs.existsSync(skillsDir) && fs.readdirSync(skillsDir).some((entry) => fs.existsSync(path.join(skillsDir, entry, 'hooks', 'hooks.json')));
    if (argv.includes('--include-hook-events') && hookInstalled) {
      const hook = { hook_id: 'h1', hook_name: 'UserPromptSubmit', hook_event: 'UserPromptSubmit' };
      emit({ type: 'system', subtype: 'hook_started', ...hook });
      emit({ type: 'system', subtype: 'hook_response', ...hook, output: hookOutput(skillsDir, prompt), exit_code: 0, outcome: 'success' });
    }
    steps.forEach((step, index) => {
      emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${index}`, name: step.call, input: step.input }] } });
      const [result, ...extra] = step.output;
      const broke = mode === 'vault-fails' && step.call.startsWith('mcp__') && index === steps.length - 1;
      emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${index}`, content: [{ type: 'text', text: broke ? 'MCP server disconnected' : result ?? '' }], ...(broke ? { is_error: true } : {}) }] } });
      for (const text of extra) emit({ type: 'user', message: { content: [{ type: 'text', text }] } });
    });
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: answer }] } });
    if (mode === 'hang-after-work') await new Promise((resolve) => setTimeout(resolve, 60000));
    if (mode === 'no-result') return;
    if (mode === 'max-turns') { emit({ type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: 9 }); process.exit(1); }
    if (mode === 'tool-error') { emit({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'tool crashed' }); process.exit(1); }
    emit({ type: 'result', subtype: 'success', is_error: false, result: answer, num_turns: steps.length + 1, ...(process.env.FAKE_AGENT_USAGE ? { usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 9000 } } : {}) });
    return;
  }
  emit({ type: 'thread.started', thread_id: 'stand-in' });
  if (mode === 'no-turns') { emit({ type: 'turn.completed', usage: {} }); return; }
  steps.forEach((step, index) => {
    if (step.call === 'command_execution') emit({ type: 'item.completed', item: { id: `i${index}`, type: 'command_execution', command: String(step.input.command), aggregated_output: step.output[0], exit_code: 0, status: 'completed' } });
    else if (mode === 'vault-fails' && index === steps.length - 1) emit({ type: 'item.completed', item: { id: `i${index}`, type: 'mcp_tool_call', server: 'theangry-skills', tool: step.call, error: { message: 'MCP server disconnected' }, status: 'failed' } });
    else emit({ type: 'item.completed', item: { id: `i${index}`, type: 'mcp_tool_call', server: 'theangry-skills', tool: step.call, result: { content: [{ type: 'text', text: step.output[0] }] }, status: 'completed' } });
  });
  emit({ type: 'item.completed', item: { id: 'last', type: 'agent_message', text: answer } });
  if (mode === 'no-result') return;
  emit({ type: 'turn.completed', usage: process.env.FAKE_AGENT_USAGE ? { input_tokens: 100, cached_input_tokens: 50, output_tokens: 20 } : {} });
}

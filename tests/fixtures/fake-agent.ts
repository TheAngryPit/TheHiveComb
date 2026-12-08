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

async function plan(host: Host, prompt: string, configDir: string): Promise<Step[]> {
  const skillsDir = path.join(configDir, 'skills');
  const own = natives(skillsDir, host);
  const index = path.join(configDir, host === 'claude' ? 'CLAUDE.md' : 'AGENTS.md');
  const hooked = host === 'claude' && fs.existsSync(skillsDir) && fs.readdirSync(skillsDir).some((entry) => fs.existsSync(path.join(skillsDir, entry, 'hooks', 'hooks.json')));
  const indexed = fs.existsSync(index) && /^- [a-z0-9-]+: /m.test(fs.readFileSync(index, 'utf8'));
  const pick = own.length > 0 ? best(prompt, own) : null;
  if (pick) {
    const text = fs.readFileSync(pick.file, 'utf8');
    if (host === 'codex') return [{ call: 'command_execution', input: { command: `cat ${pick.file}` }, output: [text] }];
    if (indexed) return [{ call: 'Read', input: { file_path: pick.file }, output: [lineNumbered(text)] }];
    return [{ call: 'Skill', input: { skill: pick.name }, output: ['Launching skill: ' + pick.name, text.replace(/^---[\s\S]*?---\n/, '')] }];
  }
  const server = servers(host, configDir).find((entry) => entry.name === 'theangry-skills');
  if (!server || !hooked) return [];
  const found = await rpc(server, 'search', { query: prompt, limit: 5 });
  const candidates = isRecord(found) && Array.isArray(found.candidates) ? found.candidates.filter(isRecord) : [];
  const top = candidates[0];
  const prefix = host === 'claude' ? 'mcp__theangry-skills__' : '';
  const steps: Step[] = [{ call: `${prefix}search`, input: { query: prompt }, output: [JSON.stringify(found)] }];
  if (top && typeof top.handle === 'string') steps.push({ call: `${prefix}load`, input: { handle: top.handle }, output: [JSON.stringify(await rpc(server, 'load', { handle: top.handle }))] });
  return steps;
}

export async function runFakeAgent(host: Host, argv: string[]): Promise<void> {
  const prompt = host === 'claude' ? argv[argv.indexOf('-p') + 1] ?? '' : argv[argv.length - 1] ?? '';
  const configDir = (host === 'claude' ? process.env.CLAUDE_CONFIG_DIR : process.env.CODEX_HOME) ?? path.join(os.homedir(), host === 'claude' ? '.claude' : '.codex');
  const model = argv.includes('--model') ? argv[argv.indexOf('--model') + 1] ?? 'stand-in-model' : 'stand-in-model';
  const steps = await plan(host, prompt, configDir);
  const answer = `Plan for: ${prompt.slice(0, 40)}`;
  const emit = (event: unknown) => process.stdout.write(`${JSON.stringify(event)}\n`);
  if (process.env.FAKE_AGENT_ENV_LOG) fs.appendFileSync(process.env.FAKE_AGENT_ENV_LOG, JSON.stringify({ config: configDir, home: process.env.HOME, keys: Object.keys(process.env) }) + '\n');
  if (process.env.FAKE_AGENT_FAIL === '1') { process.stderr.write('stand-in host: forced failure\n'); process.exit(3); }
  if (host === 'claude') {
    emit({ type: 'system', subtype: 'init', model });
    steps.forEach((step, index) => {
      emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${index}`, name: step.call, input: step.input }] } });
      const [result, ...extra] = step.output;
      emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${index}`, content: [{ type: 'text', text: result ?? '' }] }] } });
      for (const text of extra) emit({ type: 'user', message: { content: [{ type: 'text', text }] } });
    });
    emit({ type: 'assistant', message: { content: [{ type: 'text', text: answer }] } });
    emit({ type: 'result', subtype: 'success', is_error: false, result: answer, num_turns: steps.length + 1 });
    return;
  }
  emit({ type: 'thread.started', thread_id: 'stand-in' });
  steps.forEach((step, index) => {
    if (step.call === 'command_execution') emit({ type: 'item.completed', item: { id: `i${index}`, type: 'command_execution', command: String(step.input.command), aggregated_output: step.output[0], exit_code: 0, status: 'completed' } });
    else emit({ type: 'item.completed', item: { id: `i${index}`, type: 'mcp_tool_call', server: 'theangry-skills', tool: step.call, result: { content: [{ type: 'text', text: step.output[0] }] }, status: 'completed' } });
  });
  emit({ type: 'item.completed', item: { id: 'last', type: 'agent_message', text: answer } });
  emit({ type: 'turn.completed', usage: {} });
}

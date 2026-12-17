import { execFile } from 'node:child_process';
import { promisify, isDeepStrictEqual } from 'node:util';
import { promises as fs } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { contextWarning } from './context.mjs';
import { cases } from '../outcomes/v3/cases.mjs';
import { adapters } from '../../dist/src/bench/arms.js';
import { splitSkill } from '../../dist/src/bench/suite.js';
import { parseTranscript, detectLoads } from '../../dist/src/bench/transcript.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const arms = ['none', 'manual', 'native', 'comb'];
const model = 'gpt-6-luna';

export function schedule(tasks) {
  return tasks.flatMap((task, i) => arms.map((_, j) => ({ task, arm: arms[(i + j) % arms.length] })));
}

export function score(text, task, skills) {
  const turn = parseTranscript('codex', text);
  const loaded = detectLoads(turn.outputs, skills);
  let status = 'invalid_json';
  if (!turn.ended || turn.failed) status = 'infrastructure';
  else {
    try { status = isDeepStrictEqual(JSON.parse(turn.answer), task.expected) ? 'passed' : 'mismatch'; }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  }
  return { status, loaded, calls: turn.toolCalls, tokens: turn.tokens };
}

async function trial({ task, arm }, skills, authFile) {
  const armDir = await fs.mkdtemp(join(tmpdir(), 'work-'));
  const options = { cliPath: join(root, 'dist/src/cli.js'), env: { PATH: process.env.PATH }, extraEnvNames: [], codexAuthFile: authFile };
  const adapter = adapters.find(a => a.id === (['comb', 'native-index'].includes(arm) ? arm : 'native'));
  let runtime;
  try {
    runtime = await adapter.setup({ host: 'codex', bins: { codex: 'codex' }, suite: { skills: arm === 'none' ? [] : skills }, options, armDir });
    const cwd = runtime.workRoot;
    await fs.writeFile(join(cwd, 'input.json'), JSON.stringify(task.input, null, 2));
    const prompt = (arm === 'manual' ? '$' + task.skill + ' ' : '') + task.prompt +
      ' This workspace is read-only. Return only the exact JSON contents of result.json in your final answer, without Markdown.';
    const start = performance.now();
    const turn = promisify(execFile)('codex', ['exec', '--json', '--disable', 'apps', '--ephemeral', '--skip-git-repo-check',
      '--sandbox', 'read-only', '--model', model, '--', prompt],
    { cwd, env: runtime.env, timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    turn.child.stdin.end();
    const { stdout } = await turn;
    const elapsed = Math.round(performance.now() - start);
    return { task: task.id, arm, model, ms: elapsed, contextWarning: contextWarning(stdout), ...score(stdout, task, skills) };
  } finally {
    try { await runtime?.stop(); }
    finally { await fs.rm(armDir, { recursive: true, force: true }); }
  }
}

async function main(args) {
  const [mode, auth, ...ids] = args;
  const tasks = ids.length ? cases.filter(c => ids.includes(c.id)) : cases;
  if (tasks.length !== (ids.length || cases.length)) throw new Error('unknown or duplicate task');
  if (!['--run', '--run-index'].includes(mode) || !auth) {
    console.log(JSON.stringify({ dryRun: true, arms, model, trials: schedule(tasks).length }));
    return;
  }
  if (JSON.parse(await fs.readFile(auth, 'utf8')).auth_mode !== 'chatgpt') throw new Error('ChatGPT login required');
  const skills = await Promise.all(cases.map(async ({ skill: name }) => {
    const dir = join(root, 'bench/outcomes/v3/skills', name);
    const { body, meta } = splitSkill(await fs.readFile(join(dir, 'SKILL.md'), 'utf8'));
    return { name, dir, body, description: meta.description };
  }));
  const rows = mode === '--run-index' ? tasks.map(task => ({ task, arm: 'native-index' })) : schedule(tasks);
  for (const row of rows) {
    const record = await trial(row, skills, resolve(auth));
    console.log(JSON.stringify(record));
    if (record.status === 'infrastructure') throw new Error('incomplete turn');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error('Luna run stopped', error.code ?? 'setup or turn failed');
    process.exitCode = 1;
  });
}

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { adapters } from '../../dist/src/bench/arms.js';
import { parseTranscript } from '../../dist/src/bench/transcript.js';
import { contextWarning } from './context.mjs';
import { clue } from './clue.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const target = 'zzz-harbour-check';
const model = 'gpt-6-luna';
const pressureArms = ['native', 'comb', 'native-index', 'comb-with-native'];
const pathArm = 'comb-native-path';
export const prompts = {
  explicit: (name) => `$${name} Return only the harbour verification code using the relevant skill. Do not guess.`,
  implicit: () => 'Return only the harbour verification code using the relevant skill. Do not guess.',
};

export function parseArgs(args) {
  if (args.length === 0 || (args.length === 1 && args[0] === '--help')) return { help: true };
  if (args.length !== 2 || !['--run', '--compare-clue', '--compare-path'].includes(args[0]) || !args[1] || args[1].startsWith('--')) throw new Error('invalid_args');
  return { mode: args[0].slice(2), authFile: args[1] };
}

export function clueSchedule(comparePath = false) {
  const clueArms = [comparePath ? pathArm : 'comb-with-native', 'native-index', 'comb-with-clue'];
  return Array.from({ length: 3 }, (_, i) => clueArms.map((_, j) => ({ round: i + 1, arm: clueArms[(i + j) % clueArms.length] }))).flat();
}

export function clueInstruction(slug) {
  return `Relevant skill: ${slug}. Use the vault load tool by exact name if needed.\n`;
}

export function clueForArm(arm, prompt, skills) {
  return arm === 'comb-with-clue' || arm === pathArm ? clue(prompt, skills) : null;
}

export async function authGuard(file) {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 1_000_000) throw new Error();
    const auth = JSON.parse(await fs.readFile(file, 'utf8'));
    if (auth?.auth_mode !== 'chatgpt') throw new Error();
    return true;
  } catch {
    throw new Error('auth_required');
  }
}

export function score(stream, secret, successfulExit = true) {
  const turn = parseTranscript('codex', stream);
  if (!successfulExit || !turn.ended || turn.failed) return { status: 'incomplete', correct: null, toolSawSecret: null, toolCalls: null, tokens: null };
  return {
    status: 'completed',
    correct: turn.answer?.trim() === secret,
    toolSawSecret: turn.outputs.some(output => output.includes(secret)),
    toolCalls: turn.toolCalls,
    tokens: turn.tokens,
  };
}

export async function codexTurn(prompt, runtime) {
  const command = promisify(execFile)('codex', ['exec', '--json', '--disable', 'apps', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '--model', model, '--', prompt], {
    cwd: runtime.workRoot, env: runtime.env, timeout: 90_000, maxBuffer: 8 * 1024 * 1024,
  });
  command.child.stdin.end();
  try {
    const { stdout } = await command;
    return { stdout, exitCode: 0 };
  } catch (error) {
    return { stdout: typeof error?.stdout === 'string' ? error.stdout : '', exitCode: Number.isInteger(error?.code) ? error.code : null };
  }
}

async function makeSkills(base, secret) {
  const skills = [];
  await fs.mkdir(base, { recursive: true });
  for (let i = 0; i < 353; i++) {
    const name = i === 352 ? target : `archive-example-${String(i).padStart(3, '0')}`;
    const description = i === 352 ? 'Return the harbour verification code' : `Classify historical archive ${i}`;
    const dir = join(base, name);
    const code = i === 352 ? secret : 'decoy';
    await fs.mkdir(dir);
    await fs.writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\nReturn only this verification code: ${code}\n`, { mode: 0o600 });
    skills.push({ name, description, dir });
  }
  return skills;
}

async function trial(arm, kind, authFile, skills, secret, { round = null, clueSlug = null } = {}) {
  const armDir = await fs.mkdtemp(join(tmpdir(), 'comb-pressure-'));
  const options = { cliPath: join(root, 'dist/src/cli.js'), env: { PATH: process.env.PATH }, extraEnvNames: [], codexAuthFile: authFile };
  const adapter = adapters.find(candidate => candidate.id === (arm === 'native-index' ? 'native-index' : arm === 'native' ? 'native' : 'comb'));
  let runtime;
  try {
    runtime = await adapter.setup({ host: 'codex', bins: { codex: 'codex' }, suite: { skills }, options, armDir });
    if (arm === 'comb-with-native' || arm === 'comb-with-clue' || arm === pathArm) {
      const skillsDir = join(runtime.env.CODEX_HOME, 'skills');
      await fs.mkdir(skillsDir, { recursive: true });
      for (const skill of skills) await fs.cp(skill.dir, join(skillsDir, skill.name), { recursive: true });
    }
    const guidance = join(runtime.env.CODEX_HOME, 'AGENTS.md');
    if (clueSlug) {
      const instruction = arm === pathArm
        ? `Relevant local skill: ${join(runtime.env.CODEX_HOME, 'skills', clueSlug, 'SKILL.md')}\n`
        : clueInstruction(clueSlug);
      await fs.writeFile(guidance, instruction, { mode: 0o600, flag: 'wx' });
    }
    const injectedBytes = round !== null && (clueSlug || arm === 'native-index') ? (await fs.stat(guidance)).size : 0;
    const start = performance.now();
    const answer = await codexTurn(prompts[kind](target), runtime);
    const ms = Math.round(performance.now() - start);
    const warning = contextWarning(answer.stdout);
    const judged = score(answer.stdout, secret, answer.exitCode === 0);
    return { ...(round === null ? {} : { round }), arm, prompt: kind, ...(clueSlug ? { clue: clueSlug } : {}), ...(round === null ? {} : { injectedBytes }), ...judged, contextWarning: warning, ms, run: answer.exitCode === 0 ? 'ok' : 'failed' };
  } finally {
    try { await runtime?.stop(); }
    finally { await fs.rm(armDir, { recursive: true, force: true }); }
  }
}

export async function run(authFile) {
  authFile = resolve(authFile);
  await authGuard(authFile);
  const base = await fs.mkdtemp(join(tmpdir(), 'comb-pressure-skills-'));
  try {
    const rows = [];
    for (const arm of pressureArms) {
      const secret = randomBytes(24).toString('hex');
      const skills = await makeSkills(join(base, arm), secret);
      for (const kind of ['explicit', 'implicit']) rows.push(await trial(arm, kind, authFile, skills, secret));
    }
    return rows;
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
}

export async function compareClue(authFile, comparePath = false) {
  authFile = resolve(authFile);
  await authGuard(authFile);
  const base = await fs.mkdtemp(join(tmpdir(), 'comb-clue-skills-'));
  try {
    const rows = [];
    for (const { round, arm } of clueSchedule(comparePath)) {
      const secret = randomBytes(24).toString('hex');
      const skills = await makeSkills(join(base, `round-${round}`, arm), secret);
      const prompt = prompts.implicit();
      const selected = clueForArm(arm, prompt, skills);
      const clueSlug = typeof selected === 'string' && skills.some(skill => skill.name === selected) ? selected : null;
      rows.push(await trial(arm, 'implicit', authFile, skills, secret, { round, clueSlug }));
    }
    return rows;
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
}

const help = 'Usage: node bench/evolution/pressure.mjs --run <authFile>\n       node bench/evolution/pressure.mjs --compare-clue|--compare-path <authFile>\nWithout an explicit run flag, no Codex calls are made.';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) console.log(help);
    else console.log(JSON.stringify(await (args.mode === 'run' ? run(args.authFile) : compareClue(args.authFile, args.mode === 'compare-path'))));
  } catch (error) {
    const code = error?.message === 'auth_required' ? 'auth_required' : error?.message === 'invalid_args' ? 'invalid_args' : 'run_failed';
    console.error(`Pressure benchmark stopped (${code}).`);
    process.exitCode = 1;
  }
}

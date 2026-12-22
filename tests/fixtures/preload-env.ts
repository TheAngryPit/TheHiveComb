import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startGateway } from '../../src/gateway/server.js';
import { cli, post, rpc, type Reply } from './gateway.js';
import { fakeSystemOne, privateKey, type Answering } from './system-one.js';

export const viewKey = 'theangryskills/view';
export const alphaBody = '# alpha-design\nALPHA-BODY-CANARY\n';
export const betaBody = '# beta-security\nBETA-BODY-CANARY\n';
export const prompt = 'make the landing page fonts nicer';
export const hosts = ['claude', 'openclaw', 'codex'] as const;
export type Host = typeof hosts[number];
type Model = Awaited<ReturnType<typeof fakeSystemOne>>;
export type Env = {
  port: number;
  gatewayDir: string;
  vault: string;
  model: Model;
  keyFile: string;
  tokens: Record<Host, string>;
  ids: Record<Host, string>;
  call: (method: string, params: unknown, host?: Host) => Promise<Reply>;
  hint: (params: unknown, host?: Host) => Promise<Reply['json']>;
  activations: (expected: number) => Promise<Array<Record<string, unknown>>>;
};

export async function bundleRevision(dir: string): Promise<string> {
  const found: Array<[string, string]> = [];
  const walk = async (current: string, prefix: string): Promise<void> => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) await walk(path.join(current, entry.name), `${prefix}${entry.name}/`);
      else found.push([`${prefix}${entry.name}`, createHash('sha256').update(await fs.readFile(path.join(current, entry.name))).digest('hex')]);
    }
  };
  await walk(dir, '');
  const lines = found.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([file, digest]) => `${file}\0${digest}\n`).join('');
  return `sha256:${createHash('sha256').update(lines).digest('hex')}`;
}

export async function writeVault(vault: string, options: { alphaBody?: string; alphaDescription?: string } = {}): Promise<void> {
  const skills: Array<[string, string, string]> = [
    ['alpha-design', options.alphaDescription ?? 'Polish landing page typography and layout. Use when the page needs nicer fonts. Not for backend work.', options.alphaBody ?? alphaBody],
    ['beta-security', 'Audit authentication flows', betaBody],
  ];
  for (const [name, description, body] of skills) {
    await fs.mkdir(path.join(vault, name, 'refs'), { recursive: true });
    await fs.writeFile(path.join(vault, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n${body}`);
    await fs.writeFile(path.join(vault, name, 'refs', 'guide.md'), `guide for ${name}`);
  }
}

export async function readActivations(gatewayDir: string, expected: number): Promise<Array<Record<string, unknown>>> {
  let rows: Array<Record<string, unknown>> = [];
  const attempts = expected === 0 ? 15 : 200;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const db = new DatabaseSync(path.join(gatewayDir, 'usage.sqlite'), { readOnly: true, timeout: 5_000 });
      rows = db.prepare('SELECT * FROM skill_activation ORDER BY id').all();
      db.close();
      if (expected > 0 && rows.length >= expected) return rows;
    } catch (error) {
      if (!(error instanceof Error) || !/no such table|unable to open database/.test(error.message)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return rows;
}

export async function withGateway(options: { decisionOrigin?: "test" | "unknown"; observe?: import("../../src/gateway/decision-inference.js").DecisionObserver; answer: Answering & { status?: number; hold?: Promise<void> }; preload: boolean; before?: (env: { vault: string; gatewayDir: string }) => Promise<void> }, run: (env: Env) => Promise<void>): Promise<void> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'preload-'));
  const vault = path.join(base, 'vault');
  const gatewayDir = path.join(base, 'gateway');
  await writeVault(vault);
  await options.before?.({ vault, gatewayDir });
  const tokens: Partial<Record<Host, string>> = {};
  const ids: Partial<Record<Host, string>> = {};
  for (const host of hosts) {
    const enrolled = cli(['enroll', '--gateway-dir', gatewayDir, '--mode', 'owner-vault', '--host', host, '--vault-root', vault]);
    tokens[host] = enrolled.body.token;
    ids[host] = enrolled.body.harness_id;
  }
  const model = await fakeSystemOne(options.answer);
  const keyFile = await privateKey();
  const hintSet = cli(['hint', '--gateway-dir', gatewayDir, '--action', 'set', '--key-file', keyFile, '--base-url', model.url]);
  if (hintSet.exit !== 0) throw new Error(JSON.stringify(hintSet.body));
  if (options.preload) {
    const preloadSet = cli(['preload', '--gateway-dir', gatewayDir, '--action', 'set', '--key-file', keyFile, '--base-url', model.url]);
    if (preloadSet.exit !== 0) throw new Error(JSON.stringify(preloadSet.body));
  }
  const gateway = await startGateway({ gatewayDir, port: 0, observe: options.observe, decisionOrigin: options.decisionOrigin });
  const call: Env['call'] = async (method, params, host = 'claude') => post(gateway.port, rpc(method, params), { token: tokens[host] });
  try {
    await run({
      port: gateway.port, gatewayDir, vault, model, keyFile, tokens: { claude: tokens.claude ?? '', openclaw: tokens.openclaw ?? '', codex: tokens.codex ?? '' },
      ids: { claude: ids.claude ?? '', openclaw: ids.openclaw ?? '', codex: ids.codex ?? '' },
      call, hint: async (params, host) => (await call('theangryskills/hint', params, host)).json.result,
      activations: (expected) => readActivations(gatewayDir, expected),
    });
  } finally {
    await gateway.close();
    await model.close();
    await fs.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}

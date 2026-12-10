import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UsageStore, type Use } from '../../src/gateway/usage.js';
import { cli, startDaemon } from './gateway.js';

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' } };
export const hash = (n: number) => n.toString(16).padStart(32, '0');
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type Caller = { host: string; token: string; harness: string };
export type Env = { port: number; vault: string; gateway: string; callers: Caller[] };

export async function withRanking(
  folders: string[],
  seed: (store: UsageStore, callers: Caller[]) => void,
  run: (env: Env) => Promise<void>,
  descriptions: Record<string, string> = {},
) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'usage-ranking-')));
  const vault = path.join(base, 'vault');
  const gateway = path.join(base, 'gateway');
  await fs.mkdir(vault);
  for (const folder of folders) {
    await fs.mkdir(path.join(vault, folder));
    await fs.writeFile(path.join(vault, folder, 'SKILL.md'), `---\nname: ${folder}\ndescription: ${descriptions[folder] ?? `Use when testing ${folder}.`}\n---\n# ${folder}\n`);
  }
  const callers: Caller[] = ['claude', 'codex', 'hermes'].map((host) => {
    const { body } = cli(['enroll', '--gateway-dir', gateway, '--mode', 'owner-vault', '--host', host, '--vault-root', vault]);
    return { host, token: body.token, harness: body.harness_id };
  });
  const store = await UsageStore.openWritable(gateway);
  try {
    seed(store, callers);
  } finally {
    store.close();
  }
  const daemon = await startDaemon(gateway);
  try {
    await run({ port: daemon.port, vault, gateway, callers });
  } finally {
    daemon.child.kill('SIGTERM');
    await new Promise((resolve) => daemon.child.once('exit', resolve));
    await fs.rm(base, { recursive: true, force: true });
  }
}

export const use = (caller: Caller, folder: string, extra: Partial<Use> = {}): Use => ({ host: caller.host, harness: caller.harness, folder, hash: hash(1), op: 'load', ...extra });

export const loads = (store: UsageStore, caller: Caller, folder: string, agoMs: number, times = 1, extra: Partial<Use> = {}) => {
  const first = Date.now() - agoMs;
  for (let i = 0; i < times; i += 1) store.record(use(caller, folder, extra), first + i * 1000);
};

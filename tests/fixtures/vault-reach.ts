import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { handleVaultMcp } from '../../src/vault/mcp.js';
import { OwnerVault } from '../../src/vault/skills.js';
import { isRecord } from './is-record.js';

export async function vaultOf(names: string[]): Promise<{ vault: OwnerVault; done: () => Promise<void> }> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-reach-'));
  for (const name of names) {
    await fs.mkdir(path.join(root, name), { recursive: true });
    await fs.writeFile(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: Use when testing ${name}.\n---\n# ${name}\n`);
  }
  return { vault: new OwnerVault(root), done: () => fs.rm(root, { recursive: true, force: true }) };
}

export function resultOf(reply: unknown): Record<string, unknown> {
  assert.ok(isRecord(reply) && isRecord(reply.result), JSON.stringify(reply));
  return reply.result;
}

export async function initializeReply(vault: OwnerVault, options: Parameters<typeof handleVaultMcp>[3] = {}): Promise<Record<string, unknown>> {
  return resultOf(await handleVaultMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, vault, undefined, options));
}

export async function instructionsFrom(vault: OwnerVault, options: Parameters<typeof handleVaultMcp>[3] = {}): Promise<string> {
  const reply = await initializeReply(vault, options);
  assert.equal(typeof reply.instructions, 'string');
  return String(reply.instructions);
}

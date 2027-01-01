import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readRegistry } from './registry.js';
import { allowOf, readScope, validHarnessId } from './scope.js';
import { agentOf, parseView, viewKey, narrow, narrowHermesHint } from './view.js';
import type { IndexResult } from './index-command.js';

export type SelectiveRow = { folder: string; name: string; hash: string; description?: string; aliases: readonly string[] };

export function selectiveIndexDigest(rows: readonly SelectiveRow[]): string {
  const canonical = [...rows].sort((a, b) => a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0).map(row => [row.folder, row.name, row.hash, row.description ?? null, [...row.aliases]]);
  return `sha256:${createHash('sha256').update(JSON.stringify(canonical)).digest('hex')}`;
}

function includesDigest(list: unknown, digest: string) {
  return Array.isArray(list) && list.length <= 2000 && list.every((item: unknown) =>
    typeof item === 'string' && /^sha256:[a-f0-9]{64}$/.test(item)) && list.includes(digest);
}

async function approval(gatewayDir: string, revision: string | null, digest?: string): Promise<boolean> {
  try {
    if (typeof process.getuid !== 'function' || !constants.O_NOFOLLOW) return false;
    const file = path.join(gatewayDir, 'rosetta-advisory.json');
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0 || stat.size > 200_000) return false;
      const data: unknown = JSON.parse(await handle.readFile('utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data) || !('version' in data) || data.version !== 1) return false;
      if (revision !== null && (!('hashes' in data) || !includesDigest(data.hashes, revision))) return false;
      if (digest !== undefined && (!('selectiveIndices' in data) || !includesDigest(data.selectiveIndices, digest))) return false;
      const current = await fs.lstat(file);
      return (revision !== null || digest !== undefined) && current.isFile() && current.dev === stat.dev
        && current.ino === stat.ino && current.ctimeMs === stat.ctimeMs && current.size === stat.size;
    } finally { await handle.close(); }
  } catch { return false; }
}

export function selectiveIndexAllowed(gatewayDir: string, digest: string) {
  return approval(gatewayDir, null, digest);
}

export function advisoryAllowed(gatewayDir: string, revision: string, digest?: string) {
  return approval(gatewayDir, revision, digest);
}

export { selectiveAdvice } from './advisory-evidence.js';

export async function reviewSelectiveIndex(gatewayDir: string, root: string, name: string, harnessId?: string, viewJson?: string): Promise<IndexResult> {
  const blocked = (reason: string): IndexResult => ({ status: 'blocked', reason, calls: 0 });
  if (process.env.THEHIVECOMB_ROSETTA !== '1' || process.env.THEHIVECOMB_ROSETTA_FAST !== '1'
    || process.env.THEHIVECOMB_ROSETTA_SELECTIVE !== '1') return blocked('selective_pilot_disabled');
  const { OwnerVault, everything } = await import('../vault/skills.js');
  const { readStore } = await import('../vault/type-store.js');
  if (viewJson !== undefined && !harnessId) return blocked('view_requires_harness');
  const canonicalRoot = await fs.realpath(root).catch(() => null);
  if (!canonicalRoot) return blocked('unavailable_vault');
  const authorized = async () => {
    if (harnessId === undefined) return null;
    if (!validHarnessId(harnessId)) return undefined;
    const entries = await readRegistry(gatewayDir);
    const entry = entries.find(record => record.id === harnessId);
    if (!entry || entry.vault_root !== canonicalRoot) return undefined;
    return { scope: await readScope(gatewayDir, harnessId), host: entry.host };
  };
  const registration = await authorized().catch(() => undefined);
  if (registration === undefined) return blocked('unavailable_scope');
  let agent: string | null = null;
  let parsedView: ReturnType<typeof parseView> = null;
  if (viewJson !== undefined) {
    let raw: unknown;
    try { raw = JSON.parse(viewJson); } catch { return blocked('invalid_view'); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || Object.keys(raw).some(key => !['only', 'except', 'model_invocable', 'user_invocable', 'agent'].includes(key))) return blocked('invalid_view');
    const view = parseView({ _meta: { [viewKey]: raw } });
    if (!view || view === 'invalid') return blocked('invalid_view');
    if (view.identities && registration?.host !== 'hermes') return blocked('invalid_view');
    agent = agentOf({ _meta: { [viewKey]: raw } });
    parsedView = view;
  }
  const { readTerms } = await import('../vault/terms.js');
  const store = await readTerms(gatewayDir).catch(() => null);
  if (!store) return blocked('terms_store_unreadable');
  const vault = new OwnerVault(canonicalRoot, () => readStore(gatewayDir), async () => store, true);
  await vault.refresh(true);
  const scoped = allowOf(registration?.scope ?? null, agent) ?? everything;
  const allow = registration?.host === 'hermes'
    ? narrowHermesHint(scoped, parsedView, vault.all(), vault.scanComplete())
    : narrow(scoped, parsedView);
  const rows = vault.selectiveRows(allow);
  if (!rows) return blocked('incomplete_vault_scan');
  const matches = vault.all().filter(s => s.name === name && s.modelInvocable && allow(s));
  if (matches.length !== 1) return blocked('unique_automatic_skill_required');
  const skill = matches[0]!;
  if (!store.get(skill.hash)?.terms.length) return blocked('skill_not_indexed');
  const { revisionStatus, revision } = await vault.revisionEvidence(skill);
  if (revisionStatus !== 'complete' || !revision || !await vault.stillCurrent(skill)) return blocked('incomplete_skill_revision');
  if (!isDeepStrictEqual(registration, await authorized().catch(() => undefined))) return blocked('scope_changed');
  return {
    status: 'preview', reason: 'review_only', calls: 0, skill: skill.name, revision, selective_index: selectiveIndexDigest(rows),
    automatic_skills: rows.length, terms: store.get(skill.hash)!.terms,
  };
}

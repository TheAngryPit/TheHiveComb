import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { categoryIds, unclassified } from "../vault/categories.js";
import { folderNamePattern } from "../vault/names.js";
import type { Allow, VaultSkill } from "../vault/skills.js";
import { assertTrustedGatewayDir, prepareGatewayDir } from "./registry.js";

/**
 * A harness's scope: which of the vault's skills its router may find and load. No scope file means the whole vault, as before.
 *
 * This is an operator's filter on an ungoverned vault, not a Skill Binding and not an authorization: it narrows what search, catalog
 * and load show this harness, and nothing more. It is kept apart from the harness's registry entry (which is written once and named by
 * its token hash), one private file per enrolled harness, and is changed only from the CLI: no MCP tool can widen its own scope.
 *
 * Folders are the authority. A category takes in the skills that have that category now, so a skill can enter or leave when it is
 * reclassified; "unclassified" is never matched by a category, only by naming the folder.
 */
export const scopeSchema = "theangryskills.harness-scope.v1";
const agentSchema = "theangryskills.harness-scope.v2";
export const validAgent = (id: string) => /^[a-z0-9_-]{1,64}$/.test(id);
export type Scope = { folders: Set<string>; categories: Set<string>; agents?: Map<string, Set<string>>; all?: boolean };

const idPattern = /^[a-z][a-z0-9-]{0,31}-[0-9a-f]{16}$/;
const maxScopeBytes = 256 * 1024;
const maxEntries = 4000;

export const scopesDir = (gatewayDir: string) => path.join(gatewayDir, "scopes");
export const scopePath = (gatewayDir: string, harnessId: string) => path.join(scopesDir(gatewayDir), `${harnessId}.json`);

export function validHarnessId(id: string): boolean {
  return idPattern.test(id);
}

function parseScope(text: string): Scope {
  const row = JSON.parse(text) as Record<string, unknown>;
  const list = (value: unknown): value is string[] => Array.isArray(value) && value.length <= maxEntries && value.every((item) => typeof item === "string");
  if (!list(row.folders) || !list(row.categories)) throw new Error("scope_invalid");
  if (row.schema_version === agentSchema) {
    const folders = row.folders, categories = row.categories;
    if (typeof row.all !== "boolean" || (row.all && (folders.length || categories.length)) ||
        !folders.every(name => folderNamePattern.test(name)) || !categories.every(id => categoryIds.includes(id)) ||
        !Array.isArray(row.agents) || row.agents.length > 256) throw new Error("scope_invalid");
    const agents = new Map<string, Set<string>>();
    for (const item of row.agents) {
      if (typeof item?.id !== "string" || !validAgent(item.id) || agents.has(item.id) ||
          !list(item.folders) || !item.folders.every((name: string) => folderNamePattern.test(name))) throw new Error("scope_invalid");
      agents.set(item.id, new Set(item.folders));
    }
    return { folders: new Set(folders), categories: new Set(categories), all: row.all, agents };
  }
  if (row.schema_version !== scopeSchema || "agents" in row || "all" in row) throw new Error("scope_invalid");
  const folders = (row.folders).filter((name) => folderNamePattern.test(name));
  const categories = (row.categories).filter((id) => categoryIds.includes(id));
  return { folders: new Set(folders), categories: new Set(categories) };
}

/**
 * The scope of one harness, or null when it has none (the whole vault). A file that is not ours, not private, too big or malformed
 * is an error, which the gateway treats as an empty scope: an unreadable restriction never widens to everything.
 */
export async function readScope(gatewayDir: string, harnessId: string): Promise<Scope | null> {
  if (!validHarnessId(harnessId)) return null; // an id no scope file can be named by (an older enrolment) has none
  await assertTrustedGatewayDir(gatewayDir);
  let handle;
  try {
    handle = await fs.open(scopePath(gatewayDir, harnessId), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o077) || stat.size > maxScopeBytes) throw new Error("scope_untrusted");
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
    return parseScope(buffer.subarray(0, bytesRead).toString("utf8"));
  } finally {
    await handle.close();
  }
}

/** Writes a harness's scope whole (a private temporary file, then a rename), or removes it when `scope` is null. */
export async function writeScope(gatewayDir: string, harnessId: string, scope: Scope | null): Promise<void> {
  if (!validHarnessId(harnessId)) throw new Error("scope_invalid");
  const dir = await prepareGatewayDir(gatewayDir);
  const folder = scopesDir(dir);
  await fs.mkdir(folder, { mode: 0o700 }).catch((error) => { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; });
  const stat = await fs.lstat(folder);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid?.() || (stat.mode & 0o077)) throw new Error("gateway_dir_untrusted");
  const file = scopePath(dir, harnessId);
  if (scope === null) {
    await fs.unlink(file).catch((error) => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; });
    return;
  }
  if (scope.folders.size + scope.categories.size > maxEntries) throw new Error("scope_too_large");
  const policy = scope.agents ? {
    schema_version: agentSchema, all: scope.all,
    agents: [...scope.agents].map(([id, names]) => ({ id, folders: [...names].sort() })),
  } : { schema_version: scopeSchema };
  const text = JSON.stringify({ ...policy, folders: [...scope.folders].sort(), categories: [...scope.categories].sort() }) + "\n";
  if (Buffer.byteLength(text) > maxScopeBytes) throw new Error("scope_too_large");
  parseScope(text);
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temporary, text, { mode: 0o600, flag: "wx" });
  try {
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.unlink(temporary).catch(() => undefined);
    throw error;
  }
}

/** What a scope lets a harness see. No scope: everything. */
export function allowOf(scope: Scope | null, agent?: string | null): Allow | undefined {
  const parent = registrationAllow(scope);
  if (!scope?.agents) return parent;
  const folders = agent && scope.agents.get(agent);
  if (!folders) return nothing;
  return skill => folders.has(skill.folder) && (!parent || parent(skill));
}

export function registrationAllow(scope: Scope | null): Allow | undefined {
  if (!scope || scope.all) return undefined;
  return (skill: VaultSkill) => scope.folders.has(skill.folder)
    || (skill.category.category !== unclassified && scope.categories.has(skill.category.category));
}

/** Nothing at all: what an unreadable scope comes to. */
export const nothing: Allow = () => false;

export async function withScopeLock<T>(dir: string, id: string, work: () => Promise<T>): Promise<T> {
  if (!validHarnessId(id)) throw new Error("scope_invalid");
  const { lockFile } = await import("./lock.js");
  const lock = await lockFile(dir, `scope-${id}.lock`);
  try { return await work(); }
  finally { await lock.release(); }
}

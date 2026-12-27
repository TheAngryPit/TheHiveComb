import { createHash } from "node:crypto";
import { version as releaseVersion } from "../version.js";
import { categoryIds, renderDigest, unclassified } from "./categories.js";
import { freshness, getSkill, listSkills, modernProtocol, readSkillResource, serverDiscover, versionKey } from "./mcp-skills.js";
import { maxSkillNameChars, shortcutName } from "./skill-name.js";
import { everything, OwnerVault, vaultLabel, vaultSchema, type Allow, type VaultSkill } from "./skills.js";

/** The JSON-RPC method that lists the caller's whole library (see handleVaultMcp); not an MCP tool. */
export const libraryMethod = "theangryskills/library";

/** Protocol versions the gateway speaks with the initialize handshake; the client's own is echoed when it is one of these. */
export const supportedProtocols = ["2025-06-18", "2025-03-26", "2024-11-05"];
/** Every version, newest first, as server/discover and an unsupported-version error list them. */
export const allProtocols = [modernProtocol, ...supportedProtocols];

/**
 * Said once, when a client connects: what this server is, honestly, and what the vault holds. How to use the tools is in their own
 * descriptions and in the router skill, so it is not said a third time here.
 */
export const vaultInstructions =
  "Owner vault: read-only access to the operator's own skills. Ungoverned and uncertified: no policy or approval applies. Nothing here executes.";

// External constraint: Claude Code cuts server instructions past 4,096 characters (2,048 before v2.1.296), https://code.claude.com/docs/en/mcp#tool-search-for-mcp-server-authors
const instructionsCap = 4096;
const searchFirst = "For an explicit skill shortcut, load that exact name directly. Otherwise search the vault before starting any task a skill could cover, then load the best match and follow it.";
const moreReserve = 64;
const listableName = /^[a-z0-9._-]{1,64}$/;

/**
 * The instructions a client reads on connect: what the vault is, the one rule for using it, and the names of the skills this caller may load, cut to fit under the 4096-character cap.
 * A skill's name is untrusted text and this is the higher-trust channel, so only a plain slug is listed; any other skill stays findable through search.
 * A caller with no skill to load is told only what the vault is.
 */
export function instructionsFor(vault: OwnerVault, allow: Allow): string {
  const total = vault.count(allow);
  if (total === 0) return `${vaultInstructions} Vault: 0 skills.`;
  const head = `${vaultInstructions} ${renderDigest(total, vault.categoryCounts(allow))} ${searchFirst}`;
  const names = vault.library(allow).map((skill) => skill.name).filter((name) => listableName.test(name));
  if (names.length === 0) return head;
  const prefix = `${head} Skills you can load: `;
  const whole = `${prefix}${names.join(", ")}.`;
  if (whole.length < instructionsCap) return whole;
  const shown: string[] = [];
  let used = prefix.length + moreReserve;
  for (const name of names) {
    if (used + name.length + 2 >= instructionsCap) break;
    shown.push(name);
    used += name.length + 2;
  }
  return `${prefix}${shown.join(", ")}, and ${names.length - shown.length} more (search finds them).`;
}

const vaultDescriptions: Record<string, string> = {
  search: "Find skills in the operator's vault: pass a short description of the task as query. Returns ranked candidates with handles; `remaining` says how many more matched.",
  describe: "A skill's description and its full file list, by handle (or by name).",
  load: "A skill's full instructions (body) and its files, by handle from search (or by name when you already know it). Follow the body as if the skill were in your skill list.",
  read_resource: "A file that a loaded skill points at, by its resource handle.",
  catalog: "The vault's skill categories with counts; pass a category to list its skills (use offset for more).",
};
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const byHandleOrName = {
  type: "object",
  properties: {
    handle: { type: "string", description: "A handle from search or catalog." },
    name: { type: "string", description: "A skill's folder, name, or exact $name or /name shortcut." },
  },
  required: [],
  additionalProperties: false,
};
const vaultTools = [
  { name: "search", inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: ["query"], additionalProperties: false } },
  { name: "describe", inputSchema: byHandleOrName },
  { name: "load", inputSchema: byHandleOrName },
  { name: "read_resource", inputSchema: { type: "object", properties: { handle: { type: "string" } }, required: ["handle"], additionalProperties: false } },
  { name: "catalog", inputSchema: { type: "object", properties: { category: { type: "string" }, limit: { type: "number" }, offset: { type: "number" } }, required: [], additionalProperties: false } },
].map(({ name, inputSchema }) => ({
  name, description: vaultDescriptions[name]!, inputSchema, annotations,
  ...(name === "search" || name === "load" ? { _meta: { "anthropic/alwaysLoad": true } } : {}),
}));

function rpc(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function rpcError(id: unknown, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code: -32600, message } };
}

const handlePattern = /^[vr]:[0-9a-f]{24}$/;
const allCategories = [...categoryIds, unclassified];

type Status = "ok" | "not_found" | "invalid_request";
/**
 * Every answer carries the vault's honest label. One that is not ok also says why (`reason`) and what call would work (`next`),
 * so an agent corrects itself in one step instead of guessing.
 */
function answer(id: unknown, status: Status, extra: Record<string, unknown> = {}) {
  const result = { schema_version: vaultSchema, status, ...vaultLabel, ...extra };
  return rpc(id, { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result, isError: status !== "ok" });
}

export type VaultUse = { op: "load" | "describe" | "read_resource"; folder: string; hash: string };
export type VaultOptions = {
  /** Which skills this caller may see (its harness's scope); absent is the whole vault. */
  allow?: Allow;
  /** Folders in listing order for skills/list: the harness's pins, then its decayed use. `fresh` names what it installed or changed lately. */
  hot?: readonly string[];
  fresh?: readonly string[];
  usage?: ReadonlyMap<string, number>;
};

/** The protocol version a request carries in `_meta` (2026-07-28 and later put it on every request), or null for a handshake-era one. */
export function requestVersion(message: unknown): string | null | "invalid" {
  const params = message && typeof message === "object" ? (message as { params?: unknown }).params : undefined;
  const meta = params && typeof params === "object" && !Array.isArray(params) ? (params as { _meta?: unknown })._meta : undefined;
  const version = meta && typeof meta === "object" && !Array.isArray(meta) ? (meta as Record<string, unknown>)[versionKey] : undefined;
  if (version === undefined) return null;
  return typeof version === "string" ? version : "invalid";
}

/** Adds what every result carries on 2026-07-28: `resultType`. Errors and notifications are left as they are. */
function modern(reply: unknown): unknown {
  if (!reply || typeof reply !== "object" || !("result" in reply)) return reply;
  const { result } = reply as { result: unknown };
  return result && typeof result === "object" && !Array.isArray(result) ? { ...reply, result: { resultType: "complete", ...result } } : reply;
}

/** A 2026-07-28 request: no handshake, the skills extension, and today's tools unchanged. */
async function handleModern(row: { id?: unknown; method?: unknown; params?: unknown }, vault: OwnerVault, onUse: ((use: VaultUse) => void) | undefined, options: VaultOptions, allow: Allow): Promise<unknown> {
  const params = row.params && typeof row.params === "object" && !Array.isArray(row.params) ? row.params as Record<string, unknown> : {};
  const reply = (answer: { result: unknown } | { error: unknown }) => ({ jsonrpc: "2.0", id: row.id ?? null, ...answer });
  if (row.method === "server/discover") {
    await vault.refresh();
    return rpc(row.id, {
      supportedVersions: allProtocols, ...serverDiscover,
      _meta: { "io.modelcontextprotocol/serverInfo": { name: "theangry-skills-gateway", version: releaseVersion } },
      instructions: instructionsFor(vault, allow),
    });
  }
  const skills = { vault, allow, hot: options.hot ?? [], fresh: options.fresh ?? [], onRead: (skill: VaultSkill, op: "load" | "read_resource") => onUse?.({ op, folder: skill.folder, hash: skill.hash }) };
  if (row.method === "skills/list") { await vault.refresh(); return reply(await listSkills(skills)); }
  if (row.method === "skills/get") { await vault.refresh(); return reply(await getSkill(skills, params.uri)); }
  if (row.method === "resources/list") return rpc(row.id, { resources: [], ...freshness });
  if (row.method === "resources/templates/list") return rpc(row.id, { resourceTemplates: [], ...freshness });
  if (row.method === "resources/read") { await vault.refresh(); return reply(await readSkillResource(skills, params.uri)); }
  if (row.method === "tools/list") return rpc(row.id, { tools: vaultTools, ...freshness });
  if (row.method === "tools/call" || row.method === libraryMethod) {
    // the same tools as before; only the version marker in _meta is new, and the tools never read it
    return handleVaultMcp({ jsonrpc: "2.0", id: row.id, method: row.method, params: withoutVersion(params) }, vault, onUse, options);
  }
  if (typeof row.method === "string" && row.method.startsWith("notifications/")) return undefined;
  return { jsonrpc: "2.0", id: row.id ?? null, error: { code: -32601, message: "Method not found" } };
}

/** The params with the protocol version taken out of `_meta`, so the legacy path handles a modern tools call as it always has. */
function withoutVersion(params: Record<string, unknown>): Record<string, unknown> {
  const meta = params._meta && typeof params._meta === "object" && !Array.isArray(params._meta) ? { ...params._meta as Record<string, unknown> } : null;
  if (!meta) return params;
  delete meta[versionKey];
  return { ...params, _meta: meta };
}

export async function handleVaultMcp(message: unknown, vault: OwnerVault, onUse?: (use: VaultUse) => void, options: VaultOptions = {}): Promise<unknown> {
  if (!message || typeof message !== "object" || Array.isArray(message)) return rpcError(null, "invalid_request");
  const row = message as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
  if (row.jsonrpc !== "2.0" || typeof row.method !== "string") return rpcError(row.id, "invalid_request");
  const allow = options.allow ?? everything;
  const scope = options.allow ? "selected" : "all";
  const version = requestVersion(row);
  if (version !== null) {
    if (version !== modernProtocol) {
      return { jsonrpc: "2.0", id: row.id ?? null, error: { code: -32022, message: "Unsupported protocol version", data: { supported: allProtocols, requested: version } } };
    }
    return modern(await handleModern(row, vault, onUse, options, allow));
  }
  if (row.method === "initialize") {
    await vault.refresh();
    const asked = (row.params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
    return rpc(row.id, {
      protocolVersion: typeof asked === "string" && supportedProtocols.includes(asked) ? asked : supportedProtocols.at(-1),
      capabilities: { tools: {} },
      serverInfo: { name: "theangry-skills-gateway", version: releaseVersion },
      instructions: instructionsFor(vault, allow),
    });
  }
  if (row.method === "notifications/initialized" || row.method === "initialized") return undefined;
  if (row.method === "tools/list") return rpc(row.id, { tools: vaultTools });
  if (row.method === "ping") return rpc(row.id, {});
  if (row.method === "resources/list") return rpc(row.id, { resources: [] });
  if (row.method === "resources/templates/list") return rpc(row.id, { resourceTemplates: [] });
  if (row.method === libraryMethod) {
    await vault.refresh();
    const skills = vault.hintLibrary(allow);
    const revision = createHash("sha256").update(JSON.stringify(skills)).digest("hex").slice(0, 24);
    return rpc(row.id, { schema_version: vaultSchema, status: "ok", ...vaultLabel, revision, total_skills: skills.length, skills, scope, ...(vault.scanComplete() ? {} : { scan_complete: false }) });
  }
  if (row.method !== "tools/call") return { jsonrpc: "2.0", id: row.id ?? null, error: { code: -32601, message: "Method not found" } };

  const params = row.params && typeof row.params === "object" ? row.params as { name?: unknown; arguments?: unknown } : {};
  const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
    ? params.arguments as Record<string, unknown> : {};
  const name = params.name;
  if (typeof name !== "string" || !vaultTools.some((tool) => tool.name === name)) return rpcError(row.id, "invalid_request");
  await vault.refresh();
  // A scan that could not account for every entry proves nothing about what is missing: an empty answer then is not "no such skill".
  const partial = vault.scanComplete() ? {} : { scan_complete: false };
  // Counting a use is a side note: whatever it does, it cannot change the answer.
  const used = (op: VaultUse["op"], forHandle: string) => {
    try {
      const skill = vault.identify(forHandle);
      if (skill) onUse?.({ op, ...skill });
    } catch {
      /* never the reason a skill cannot be loaded */
    }
  };

  if (name === "search") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) return answer(row.id, "invalid_request", { reason: "query_required", next: "search with { query: \"a short description of the task\" }" });
    if (query.length > 256) return answer(row.id, "invalid_request", { reason: "query_too_long", next: "search with a query of at most 256 characters" });
    const limit = Number.isInteger(args.limit) && (args.limit as number) > 0 ? Math.min(args.limit as number, 20) : 10;
    const { candidates, remaining } = vault.search(query, limit, allow, options.usage);
    return answer(row.id, "ok", { candidates, remaining, total_skills: vault.count(allow), scope, ...partial });
  }
  if (name === "catalog") {
    const counts = vault.categoryCounts(allow);
    const category = typeof args.category === "string" ? args.category.trim().toLowerCase() : "";
    if (!category) {
      return answer(row.id, "ok", {
        total_skills: vault.count(allow), digest: renderDigest(vault.count(allow), counts), scope, ...partial,
        categories: allCategories.map((id) => ({ category: id, count: counts.get(id) ?? 0 })).filter((entry) => entry.count > 0),
      });
    }
    if (!allCategories.includes(category)) {
      return answer(row.id, "not_found", { reason: "unknown_category", known_categories: allCategories, next: "catalog with no category lists the ones that have skills" });
    }
    const limit = Number.isInteger(args.limit) && (args.limit as number) > 0 ? Math.min(args.limit as number, 50) : 30;
    const offset = Number.isInteger(args.offset) && (args.offset as number) > 0 ? args.offset as number : 0;
    return answer(row.id, "ok", { ...vault.catalog(category, limit, allow, offset), scope, ...partial });
  }

  if (name === "read_resource") {
    if (args.handle === undefined) return answer(row.id, "invalid_request", { reason: "handle_required", next: "read_resource with a resource handle from load or describe" });
    const handle = typeof args.handle === "string" && handlePattern.test(args.handle) ? args.handle : null;
    if (!handle) return answer(row.id, "not_found", { reason: "unknown_handle", next: "load the skill again for its file handles" });
    const owner = vault.skillOf(handle);
    const found = owner && allow(owner) && await vault.stillCurrent(owner) ? await vault.readResource(handle) : null;
    if (found && owner && allow(owner) && await vault.stillCurrent(owner) && allow(owner)) {
      used("read_resource", handle);
      return answer(row.id, "ok", found);
    }
    return missing(row.id, handle);
  }

  // describe and load: by handle, or by name when the skill is already known
  const handle = typeof args.handle === "string" && handlePattern.test(args.handle) ? args.handle : null;
  const typed = typeof args.name === "string" ? args.name.trim() : "";
  const shortcut = shortcutName(typed);
  let skill: VaultSkill | null = null;
  if (args.handle !== undefined && !handle) {
    // a handle that is not even the shape of one names nothing: the same answer as an unknown one, never a hint at a path
    return answer(row.id, "not_found", { reason: "unknown_handle", next: "search again for a fresh handle" });
  }
  if (handle) {
    const owner = vault.skillOf(handle);
    skill = owner && allow(owner) && owner.handle === handle ? owner : null;
    if (!skill) return missing(row.id, handle);
  } else if (typed && (shortcut ?? typed).length <= maxSkillNameChars) {
    const exact = vault.byName(typed, allow);
    const found = shortcut && "closest" in exact ? vault.byName(shortcut, allow) : exact;
    if ("closest" in found) {
      if (shortcut) return answer(row.id, "not_found", { reason: "unknown_name", next: "Tell the user this shortcut is unavailable. Do not substitute another skill." });
      return answer(row.id, "not_found", { reason: "unknown_name", closest: found.closest, next: found.closest.length ? `${name} with one of the closest names` : "search with a short description of the task" });
    }
    skill = found.skill;
  } else {
    return answer(row.id, "invalid_request", { reason: "handle_or_name_required", next: `${name} with { handle } from search, or { name }` });
  }
  if (name === "describe") {
    used("describe", skill.handle);
    return answer(row.id, "ok", { candidate: vault.describe(skill.handle) });
  }
  if (!await vault.stillCurrent(skill)) {
    await vault.refresh(true);
    if (handle) return missing(row.id, handle);
    const exact = vault.byName(typed, allow);
    const found = shortcut && "closest" in exact ? vault.byName(shortcut, allow) : exact;
    if (!("skill" in found) || !await vault.stillCurrent(found.skill)) return answer(row.id, "not_found", { reason: "unknown_name", next: "search again for the current skill" });
    skill = found.skill;
  }
  if (!allow(skill)) return missing(row.id, skill.handle);
  used("load", skill.handle);
  return answer(row.id, "ok", vault.load(skill.handle)!);

  /** A handle that names nothing this caller may see: stale (its skill changed), or simply unknown. Out of scope reads as unknown. */
  function missing(id: unknown, gone: string) {
    const stale = vault.stale(gone, allow);
    if (stale && stale.current) {
      return answer(id, "not_found", {
        reason: "stale_handle", current_handle: stale.current.handle,
        next: gone.startsWith("r:") ? "the skill changed since this file's handle was issued: load current_handle for fresh file handles" : "the skill changed since this handle was issued: use current_handle",
      });
    }
    return answer(id, "not_found", { reason: "unknown_handle", next: "search again for a fresh handle" });
  }
}

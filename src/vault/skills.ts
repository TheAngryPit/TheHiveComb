import { createHash } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { classify, type Classification } from "./categories.js";
import { maxSkillNameChars } from "./skill-name.js";
import { digestOf, overrideKey, type TypeEntry, type TypeStore } from "./type-store.js";
import { engine } from "../native/engine.js";

/**
 * Owner-vault mode: the operator's own skill folder served read-only through the five router operations.
 * It is deliberately NOT the governed V2 path: no policy, no approvals, no certification. Every response says so.
 */
export const vaultSchema = "theangryskills.owner-vault.v1";
export const vaultLabel = { mode: "owner_vault", governed: false, certified: false } as const;

const maxSkills = 2000;
const scanBatchSize = 32;
const maxOpenEntries = 8;
const maxEntriesExamined = 20000;
const maxSkillBytes = 1024 * 1024;
const maxResourceBytes = 1024 * 1024;
export const maxResources = 200;
const maxDepth = 4;
const rescanAfterMs = 1000;

export type VaultSkill = {
  handle: string;
  /** The vault folder this skill lives in (what pins and overrides are named by). */
  folder: string;
  /** Hash of the skill text: what a stored model or operator classification is keyed by. */
  hash: string;
  name: string;
  description: string;
  type: string | null;
  /** False when the skill says `disable-model-invocation: true`: only a person starts it by name, a model is never pointed at it. */
  modelInvocable: boolean;
  userInvocable: boolean;
  category: Classification;
  dir: string;
  body: Buffer;
  resources: Array<{ handle: string; path: string; size: number }>;
  resourcesComplete: boolean;
  tokens: Map<string, number>;
};

type Resource = VaultSkill["resources"][number];

/** Which skills a caller may see. The default is all of them; a harness's scope narrows it (see gateway/scope.ts). */
export type Allow = (skill: VaultSkill) => boolean;
export const everything: Allow = () => true;

/** A search candidate's description is cut here: enough for the "Use when" clause that decides a match, not the whole page. */
export const searchDescriptionChars = 280;
export const hintExcerptChars = 700;
const frontmatter = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;
export function bodyExcerpt(body: Buffer, chars: number): string {
  return body.toString("utf8").replace(frontmatter, "").replace(/\s+/g, " ").trim().slice(0, chars);
}
export type HintSkill = { name: string; folder: string; description: string; full: string; excerpt: string };
/** `load` lists this many of a skill's files; `describe` has them all. */
export const loadResourceCap = 30;
/** Handles of skills that changed or went, remembered so a stale handle can be told from a wrong one. */
const retiredCap = 2000;

// Words that open nearly every skill description ("Use when the user ...") or glue sentences together say nothing about
// which skill is wanted, so neither the index nor a query counts them.
const stopwords = new Set(["a", "an", "the", "to", "of", "and", "or", "for", "in", "on", "with", "is", "are", "be", "it", "this", "that",
  "i", "you", "my", "your", "from", "by", "as", "at", "use", "used", "using", "when", "user", "users", "skill", "skills", "want", "wants",
  "do", "does", "can", "will", "should", "how", "what", "me", "we", "not", "any", "all", "also", "into", "if", "so"]);

export function words(text: string): string[] {
  return (text.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => !stopwords.has(word));
}

const queryNoise = new Set([
  "das", "der", "die", "den", "dem", "des", "ein", "eine", "einen", "einer", "für", "und", "mit", "von", "ist", "wie", "was", "wir", "du",
  "como", "para", "uma", "por", "com", "dos", "que", "qual", "quero", "fazer",
]);

export function arithmeticOnly(query: string) {
  const expression = query.normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ")
    .replace(/^(?:what is|how much is|calculate|quanto é|quanto dá|calcula|wie viel ist|wie viel sind|was ist|berechne) /u, "")
    .replace(/[?.!] (?:(?:answer|reply|respond) (?:briefly|concisely)|(?:responde|responda) (?:brevemente|de forma (?:breve|curta|concisa)|em poucas palavras)|antworte (?:knapp|kurz|kurz und bündig))[.!]?$/u, "")
    .replace(/[?.!] (?:answer|reply|respond|responde|responda|antworte) (?:in|em) (?:(?:up to|at most|até|no máximo|höchstens|maximal) )?[\p{L}\d]+ (?:lines?|linhas?|zeilen?|words?|palavras?|wörter|wörtern)[.!]?$/u, "");
  return /^-?\d+(?:[.,]\d+)?(?: ?(?:[+*/×÷−-]|plus|minus|times|divided by|mais|menos|vezes|dividido por|mal|geteilt durch) ?-?\d+(?:[.,]\d+)?)+[?!.]?$/u.test(expression);
}

function searchWords(query: string) {
  const tokens = words(query).slice(0, 16);
  if (tokens.length < 2) return tokens;
  const acronyms = new Set(query.match(/(?<![\p{L}\p{N}])[A-Z]{2,}(?![\p{L}\p{N}])/gu)?.map(token => token.toLowerCase()));
  const ambiguous = new Set(tokens.filter(token => queryNoise.has(token) && !acronyms.has(token)));
  const marker = ambiguous.size === 1 ? "~" : "@";
  return tokens.map((token, i) => ambiguous.has(token) ? (i > 0 && tokens[i - 1] === tokens[i + 1] ? "@" : marker) + token : token);
}

function searchTokens(skill: VaultSkill) {
  const tokens = skill.tokens;
  const entries = new Map(tokens);
  for (const match of (skill.name + " " + skill.description).matchAll(/(?<![\p{L}\p{N}])[A-Z]{2,}(?![\p{L}\p{N}])/gu)) {
    const term = match[0].toLowerCase();
    if (queryNoise.has(term)) entries.set("@" + term, 0.1);
  }
  for (const term of words(skill.name + " " + skill.folder)) {
    if (queryNoise.has(term)) entries.set("@" + term, 0.2);
  }
  for (const word of tokens.keys()) {
    if (queryNoise.has(word)) entries.set("~" + word, entries.get("@" + word) ?? 0.05);
    if (word.length < 5 || !/^[\p{Script=Latin}]+$/u.test(word) || !/[^a-z]/.test(word)) continue;
    const folded = word.normalize("NFD").replace(/\p{M}/gu, "");
    if (word !== folded && !entries.has(folded)) entries.set(folded, 0.25);
  }
  return [...entries];
}

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) return v.slice(1, -1);
  return v;
}

/** Just enough frontmatter for `name`, `description` and `metadata.type`; anything cleverer is ignored, never executed. */
export function parseFrontmatter(text: string): { name?: string; description?: string; type?: string; disableModelInvocation?: true; disableUserInvocation?: true } {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return {};
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end < 0) return {};
  const out: { name?: string; description?: string; type?: string; disableModelInvocation?: true; disableUserInvocation?: true } = {};
  let block: string | null = null;
  for (let i = 1; i < end; i++) {
    const line = lines[i]!;
    const top = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (top) {
      block = top[1]!;
      let value = top[2]!;
      if (block === "name" || block === "description") {
        if (/^[>|][+-]?$/.test(value.trim()) || value.trim() === "") {
          const parts: string[] = [];
          while (i + 1 < end && /^\s+\S/.test(lines[i + 1]!)) parts.push(lines[++i]!.trim());
          value = parts.join(" ");
        }
        out[block] = unquote(value);
      }
      if (block === "user-invocable" && unquote(value).trim() === "false") out.disableUserInvocation = true;
      if (block === "disable-model-invocation" && unquote(value).trim() === "true") out.disableModelInvocation = true;
      continue;
    }
    const nested = /^\s+type:\s*(.+)$/.exec(line);
    if (block === "metadata" && nested) out.type = unquote(nested[1]!);
  }
  return out;
}

/**
 * Opens `target`, then proves the open file is a regular file that really lives inside `root`: the path resolved AFTER
 * the open must be inside root and must be the very file that was opened (same device and inode). O_NOFOLLOW only covers
 * the last path component, so a parent directory swapped for a symlink, even one swapped back again, is caught here.
 */
async function readInside(root: string, target: string, limit: number): Promise<Buffer | null> {
  const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (!handle) return null;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) return null;
    const real = await fs.realpath(target).catch(() => null);
    if (!real || !real.startsWith(root + path.sep)) return null;
    const there = await fs.lstat(real).catch(() => null);
    if (!there || there.dev !== stat.dev || there.ino !== stat.ino) return null;
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
    const after = await handle.stat();
    return bytesRead === stat.size && after.size === stat.size && after.mtimeMs === stat.mtimeMs && after.ctimeMs === stat.ctimeMs ? buffer : null;
  } finally {
    await handle.close();
  }
}

async function listResources(root: string, handlePrefix: string): Promise<{ resources: Resource[]; complete: boolean }> {
  const found: Resource[] = [];
  let complete = true;
  const walk = async (dir: string, depth: number): Promise<boolean> => {
    if (depth > maxDepth) { complete = false; return false; }
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => { complete = false; return []; });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (await walk(full, depth + 1)) return true; continue; }
      if (!entry.isFile()) continue; // symlinks and specials are never served
      const relative = path.relative(root, full);
      if (relative === "SKILL.md") continue;
      const stat = await fs.lstat(full).catch(() => null);
      if (!stat || !stat.isFile()) { complete = false; continue; }
      if (found.length >= maxResources) { complete = false; return true; }
      found.push({ handle: `r:${digestOf(`${handlePrefix}\0${relative}`).slice(0, 24)}`, path: relative.split(path.sep).join("/"), size: stat.size });
    }
    return false;
  };
  await walk(root, 0);
  return { resources: found, complete };
}

let nextSearchId = 0;
const searchFinalizer = new FinalizationRegistry<number>(id => {
  try { engine("search", { action: "drop", id }); } catch {}
  try { engine("rosetta", { action: "drop", id }); } catch {}
});

export class OwnerVault {
  private readonly searchId = ++nextSearchId;
  private searchDirty = true;
  private languageDirty = true;
  private readonly aliases = new WeakMap<VaultSkill, string>();
  private readonly aliasPhrases = new WeakMap<VaultSkill, readonly string[]>();
  private skills = new Map<string, VaultSkill>();
  private resources = new Map<string, { skill: VaultSkill; resource: Resource }>();
  private scannedAt = 0;
  private readonly stamps = new WeakMap<VaultSkill, string>();
  private complete = false;
  private scanning: Promise<void> | null = null;
  private retired = new Map<string, string>(); // a handle that no longer names anything -> the folder it named

  /**
   * `readTypes` supplies the classifications kept outside the skill files (a model's answer, the operator's override); `readTerms`
   * the search terms built for each skill's content (see terms.ts), so a request in other words than the description's still finds it.
   */
  constructor(
    readonly root: string,
    private readonly readTypes: () => Promise<TypeStore> = async () => new Map(),
    private readonly readTerms: () => Promise<ReadonlyMap<string, { terms: readonly string[] }>> = async () => new Map(),
    readonly rosetta = process.env.THEHIVECOMB_ROSETTA === "1",
  ) { searchFinalizer.register(this, this.searchId); }

  /** Rescans at most once a second, so a skill installed a moment ago is found without a restart. */
  async refresh(force = false): Promise<void> {
    if (!force && Date.now() - this.scannedAt < rescanAfterMs) return;
    this.scanning ??= this.scan().finally(() => { this.scanning = null; });
    await this.scanning;
  }

  async refreshForDecision(): Promise<void> {
    if (Date.now() - this.scannedAt >= rescanAfterMs) return this.refresh();
    const entries = this.all();
    for (let start = 0; start < entries.length; start += scanBatchSize) {
      const changed = await Promise.all(entries.slice(start, start + scanBatchSize).map(async skill => {
        const stamp = await this.stamp(path.join(this.root, skill.folder, "SKILL.md"));
        return !stamp || stamp !== this.stamps.get(skill);
      }));
      if (changed.some(Boolean)) return this.refresh(true);
    }
  }

  private stamp(file: string) {
    return fs.lstat(file, { bigint: true }).then(
      s => s.isFile() ? [s.dev, s.ino, s.ctimeNs, s.mtimeNs, s.size].join(":") : null,
      (error: NodeJS.ErrnoException) => error.code === "ENOENT" ? undefined : null,
    );
  }

  private async scan(): Promise<void> {
    const skills = new Map<string, VaultSkill>();
    const resources = new Map<string, { skill: VaultSkill; resource: Resource }>();
    // A store that cannot be read must not take the vault down: skills then keep their declared or rule category.
    const stored = await this.readTypes().catch(() => new Map() as TypeStore);
    // Terms that cannot be read only make search narrower again, never the vault unavailable.
    const termsByHash = await this.readTerms().catch(() => new Map<string, { terms: readonly string[] }>());
    // `complete` is true only if every entry was positively accounted for: a skill, or plainly not one. Anything unreadable,
    // any limit reached, and the scan proves nothing about what is absent (the classifier prunes only on a complete scan).
    let complete = true;
    let listing: string[] = [];
    try {
      listing = await fs.readdir(this.root);
    } catch {
      complete = false;
    }
    const names = listing.filter((name) => !name.startsWith(".")).sort();
    if (names.length > maxEntriesExamined) complete = false;
    const inspectEntry = async (entry: string) => {
      const lexical = path.join(this.root, entry);
      const dir = await fs.realpath(lexical).catch(() => null);
      const info = dir ? await fs.stat(dir).catch(() => null) : null;
      if (!dir || !info) { complete = false; return null; }
      if (!info.isDirectory()) return null;
      const skillFile = path.join(dir, "SKILL.md");
      const stamp = await this.stamp(skillFile);
      if (stamp === undefined) return null;
      if (stamp === null) { complete = false; return null; }
      return { entry, dir, skillFile, stamp };
    };
    const readEntry = async (file: Awaited<ReturnType<typeof inspectEntry>>): Promise<VaultSkill | null> => {
      if (!file) return null;
      const { entry, dir, skillFile, stamp } = file;
      const body = await readInside(dir, skillFile, maxSkillBytes);
      if (!body) { complete = false; return null; }
      const meta = parseFrontmatter(body.toString("utf8"));
      const name = (meta.name || entry).slice(0, maxSkillNameChars);
      const contentHash = digestOf(body.toString("latin1"));
      const handle = `v:${digestOf(`${dir}\0${contentHash}`).slice(0, 24)}`;
      const description = (meta.description ?? "").slice(0, 1024);
      const hash = contentHash.slice(0, 32);
      const listed = await listResources(dir, handle);
      const skill: VaultSkill = {
        handle, folder: entry, hash, name, description, type: meta.type ?? null, modelInvocable: !meta.disableModelInvocation, userInvocable: !meta.disableUserInvocation, dir, body,
        category: this.categoryOf({ declared: meta.type ?? null, nameWords: [...words(name), ...words(entry)], descriptionWords: words(description) }, stored.get(overrideKey(entry)) ?? stored.get(hash)),
        resources: listed.resources, resourcesComplete: listed.complete, tokens: new Map(),
      };
      // a skill's search terms weigh no more than its description: they widen what finds it, they never outrank its own name
      const terms = (termsByHash.get(hash)?.terms ?? []).join(" ");
      if (this.rosetta) {
        this.aliases.set(skill, terms);
        if (process.env.THEHIVECOMB_ROSETTA_SELECTIVE === "1" && process.env.THEHIVECOMB_ROSETTA_FAST === "1") this.aliasPhrases.set(skill, [...(termsByHash.get(hash)?.terms ?? [])]);
      }
      for (const [text, weight] of [[name, 4], [entry, 2], [skill.description, 1], [terms, 1]] as const) {
        // A word counts once per field, so a long repetitive name or description cannot outscore a precise one.
        for (const word of new Set(words(text))) skill.tokens.set(word, (skill.tokens.get(word) ?? 0) + weight);
      }
      this.stamps.set(skill, stamp);
      return skill;
    };
    const limit = Math.min(names.length, maxEntriesExamined);
    for (let start = 0; start < limit;) {
      if (skills.size >= maxSkills) { complete = false; break; }
      const end = Math.min(start + scanBatchSize, start + maxSkills - skills.size, limit);
      const files = names.slice(start, end).map(inspectEntry);
      const batch: (VaultSkill | null)[] = new Array(files.length);
      let next = 0;
      const readNext = async () => {
        while (next < files.length) {
          const index = next++;
          batch[index] = await readEntry(await files[index]);
        }
      };
      await Promise.all(Array.from({ length: Math.min(maxOpenEntries, files.length) }, readNext));
      start = end;
      for (const skill of batch) {
        if (!skill) continue;
        const { handle } = skill;
        // Two folders can lead to one skill (a symlink alias): they share a handle, and one entry has to stand for it. The real
        // folder does, so the skill keeps its own name (otherwise the first by name); an operator override placed on any of its
        // folders still reaches it.
        const held = skills.get(handle);
        if (held) {
          const real = (row: VaultSkill) => path.basename(row.dir) === row.folder;
          const [keep, other] = real(skill) && !real(held) ? [skill, held] : [held, skill];
          if (other.category.source === "operator" && keep.category.source !== "operator") keep.category = other.category;
          if (keep === held) continue;
        }
        skills.set(handle, skill);
        for (const resource of skill.resources) resources.set(resource.handle, { skill, resource });
      }
    }
    // what the last scan served and this one does not: remembered by folder, so a caller holding it is told it is stale, not wrong
    for (const [handle, skill] of this.skills) if (!skills.has(handle)) this.retire(handle, skill.folder);
    for (const [handle, found] of this.resources) if (!resources.has(handle)) this.retire(handle, found.skill.folder);
    for (const handle of [...skills.keys(), ...resources.keys()]) this.retired.delete(handle);
    if (this.rosetta && !this.languageDirty) {
      const previous = [...this.skills.values()];
      this.languageDirty = previous.length !== skills.size || [...skills.values()].some((s, i) =>
        previous[i]?.handle !== s.handle || this.aliases.get(previous[i]!) !== this.aliases.get(s));
    }
    this.searchDirty = true;
    this.skills = skills;
    this.resources = resources;
    this.complete = complete;
    this.scannedAt = Date.now();
  }

  async stillCurrent(skill: VaultSkill): Promise<boolean> {
    const dir = await fs.realpath(path.join(this.root, skill.folder)).catch(() => null);
    const bytes = dir === skill.dir ? await readInside(dir, path.join(dir, "SKILL.md"), maxSkillBytes) : null;
    if (bytes?.equals(skill.body)) return true;
    this.scannedAt = 0;
    return false;
  }

  private retire(handle: string, folder: string): void {
    this.retired.delete(handle);
    this.retired.set(handle, folder);
    while (this.retired.size > retiredCap) this.retired.delete(this.retired.keys().next().value as string);
  }

  selectiveRows(allow: Allow = everything) {
    if (!this.rosetta || !this.complete) return null;
    const visible = this.all().filter(skill => skill.modelInvocable && allow(skill));
    if (visible.some(skill => !this.aliasPhrases.has(skill))) return null;
    return visible.map(skill => ({ folder: skill.folder, name: skill.name, hash: skill.hash, description: skill.description.normalize("NFC"), aliases: [...(this.aliasPhrases.get(skill) ?? [])] }));
  }

  /** Every current skill. */
  all(): VaultSkill[] {
    return [...this.skills.values()];
  }

  /**
   * A skill's SKILL.md and every listed file, as raw bytes, each opened the way readResource opens one; null if any cannot be read,
   * so a caller never builds a manifest that is missing a file.
   */
  async files(skill: VaultSkill, limit = maxResourceBytes): Promise<Array<{ path: string; bytes: Buffer }> | null> {
    const out = [{ path: "SKILL.md", bytes: skill.body }];
    const complete = await this.consumeResources(skill, limit, (path, bytes) => { out.push({ path, bytes }); });
    return complete ? out : null;
  }

  async consumeResources(skill: VaultSkill, limit: number, consume: (path: string, bytes: Buffer) => void): Promise<boolean> {
    for (const resource of skill.resources) {
      const bytes = await readInside(skill.dir, path.join(skill.dir, ...resource.path.split("/")), limit);
      if (!bytes) return false;
      consume(resource.path, bytes);
    }
    return true;
  }

  async bundleRevision(skill: VaultSkill): Promise<string | null> {
    const lines = await this.revisionLines(skill);
    return this.revisionOf(lines ?? await this.revisionLines(skill, true));
  }

  private revisionLines(skill: VaultSkill, fallback: true): Promise<string[]>;
  private revisionLines(skill: VaultSkill, fallback?: false): Promise<string[] | null>;
  private async revisionLines(skill: VaultSkill, fallback = false): Promise<string[] | null> {
    const lines = [`SKILL.md\0${createHash("sha256").update(skill.body).digest("hex")}\n`];
    for (const resource of skill.resources) {
      const bytes = await readInside(skill.dir, path.join(skill.dir, ...resource.path.split("/")), maxResourceBytes);
      if (!bytes && !fallback) return null;
      const digest = bytes ? createHash("sha256").update(bytes).digest("hex") : "size:" + resource.size;
      lines.push(resource.path + "\0" + digest + "\n");
    }
    return lines;
  }

  private revisionOf(lines: string[]): string {
    return `sha256:${createHash("sha256").update(lines.sort().join("")).digest("hex")}`;
  }

  async revisionEvidence(skill: VaultSkill): Promise<{ revision: string | null; revisionStatus: "complete" | "partial" | "unknown" }> {
    try {
      const before = await listResources(skill.dir, skill.handle);
      const lines = await this.revisionLines(skill);
      const after = await listResources(skill.dir, skill.handle);
      const revision = this.revisionOf(lines ?? await this.revisionLines(skill, true));
      const matches = (current: typeof before) => current.complete && current.resources.length === skill.resources.length
        && current.resources.every((resource, index) => resource.path === skill.resources[index]?.path && resource.size === skill.resources[index]?.size);
      return { revision, revisionStatus: lines && skill.resourcesComplete && matches(before) && matches(after) ? "complete" : "partial" };
    } catch {
      return { revision: null, revisionStatus: "unknown" };
    }
  }

  /** The skill a skill handle or one of its resource handles belongs to, if it is current. */
  skillOf(handle: string): VaultSkill | null {
    return this.skills.get(handle) ?? this.resources.get(handle)?.skill ?? null;
  }

  /** For a handle that no longer names anything: the folder it named, and that folder's skill now, if there is one the caller may see. */
  stale(handle: string, allow: Allow = everything): { folder: string; current: VaultSkill | null } | null {
    const folder = this.retired.get(handle);
    if (folder === undefined) return null;
    const current = [...this.skills.values()].find((skill) => skill.folder === folder && allow(skill)) ?? null;
    return { folder, current };
  }

  /**
   * A skill by the name a person would type: its folder or its own name, any case. On a miss, the closest names the caller may
   * see (sharing a prefix or contained in one another), so the next call can be right.
   */
  byName(name: string, allow: Allow = everything): { skill: VaultSkill } | { closest: string[] } {
    const wanted = name.trim().toLowerCase();
    const visible = [...this.skills.values()].filter(allow);
    const hit = visible.find((skill) => skill.folder.toLowerCase() === wanted) ?? visible.find((skill) => skill.name.toLowerCase() === wanted);
    if (hit) return { skill: hit };
    const near = (text: string) => {
      const lower = text.toLowerCase();
      return lower.includes(wanted) || wanted.includes(lower) || lower.startsWith(wanted.slice(0, 4));
    };
    const closest = [...new Set(visible.filter((skill) => wanted.length >= 2 && (near(skill.folder) || near(skill.name))).map((skill) => skill.name))].sort().slice(0, 5);
    return { closest };
  }

  /** The operator's override (by folder, or by hash), else what the skill declares, else a rule that was sure, else a model's answer, else unclassified. */
  private categoryOf(input: Parameters<typeof classify>[0], stored: TypeEntry | undefined): Classification {
    if (stored?.source === "operator") return { category: stored.category, source: "operator", confidence: 1 };
    const base = classify(input);
    if (base.source !== "none" || !stored || stored.category === "unclassified") return base;
    return { category: stored.category, source: "model", confidence: 0.5 };
  }

  /** True when the last scan accounted for every entry in the vault, so a skill missing from it really is gone. */
  scanComplete(): boolean {
    return this.complete;
  }

  /** Every skill with the category it currently has; the classify command picks the ones still unplaced. */
  skillsForClassification(): VaultSkill[] {
    return [...this.skills.values()];
  }

  count(allow: Allow = everything): number {
    if (allow === everything) return this.skills.size;
    let n = 0;
    for (const skill of this.skills.values()) if (allow(skill)) n += 1;
    return n;
  }

  discover(query: string, allow: Allow = everything) {
    if (!this.rosetta || !this.complete || query.length > 4000 || arithmeticOnly(query)) return [];
    const all = [...this.skills.values()];
    const visible = all.flatMap((s, i) => s.modelInvocable && allow(s) ? [i] : []);
    if (!visible.length) return [];
    const id = this.searchId;
    const rank = () => engine<Array<{ index: number; score: number; strong: boolean; hits: number; rareHits: number; corroborated: boolean }> | null>(
      "rosetta", {action: "rank", id, query: query.normalize("NFC"), visible});
    let result = this.languageDirty ? null : rank();
    if (result === null) {
      const entries = all.map(s => !s.modelInvocable ? {} : ({
        name: s.name, description: s.description.normalize("NFC"),
        body: s.body.subarray(0, 8192).toString("utf8").normalize("NFC"),
        aliases: this.aliases.get(s) ?? "",
      }));
      engine("rosetta", {action: "put", id, entries});
      this.languageDirty = false;
      result = rank();
    }
    const allowed = new Set(visible);
    return (result ?? []).filter(row => allowed.has(row.index)).map(row => ({
      skill: all[row.index]!, score: row.score, strong: row.strong, hits: row.hits, rareHits: row.rareHits, corroborated: row.corroborated,
    }));
  }

  /**
   * Ranked candidates, best first, at most `limit`, each description cut to `searchDescriptionChars` (and marked when it was).
   * `remaining` says how many more matched, so an agent knows whether a wider look could find more.
   */
  search(query: string, limit: number, allow: Allow = everything, usage?: ReadonlyMap<string, number>): {
    candidates: Array<{ handle: string; name: string; description: string; description_truncated?: true; type: string | null; category: string; score: number }>;
    remaining: number;
  } {
    const all = [...this.skills.values()];
    const exact = query.trim().toLowerCase();
    const exactOnly = this.rosetta && arithmeticOnly(query);
    const literalId = exactOnly && /^\d+(?:[-/]\d+)+$/u.test(exact) && /\d{2}/u.test(exact);
    const visible: Array<[number, number | string]> = [];
    for (const [i, skill] of all.entries()) {
      if (!allow(skill) || (this.rosetta && !skill.modelInvocable)) continue;
      if (exactOnly && skill.name.toLowerCase() !== exact) {
        if (!literalId) continue;
        const metadata = skill.name + " " + skill.description;
        if (!metadata.match(/\d+(?:[-/]\d+)+/gu)?.includes(exact)) continue;
      }
      const use = usage?.get(skill.folder) ?? 0;
      visible.push([i, Number.isFinite(use) ? use : String(use)]);
    }
    if (exactOnly && !visible.length) return { candidates: [], remaining: 0 };
    const put = () => {
      const ordered = all.map((skill, i) => ({skill, i})).sort((a, b) => a.skill.name.localeCompare(b.skill.name));
      const tie = new Map(ordered.map(({i}, rank) => [i, rank]));
      const document = new Map<string, number>();
      const entries = all.map((skill, i) => {
        const tokens = searchTokens(skill);
        for (const [word] of tokens) document.set(word, (document.get(word) ?? 0) + 1);
        const name = skill.name.toLowerCase().normalize("NFC");
        const joined = /^\p{L}{5,}-\p{L}{5,}$/u.test(name) ? name.replace("-", "") : undefined;
        return { tokens, tie: tie.get(i), joined };
      });
      engine("search", {action:"put", id:this.searchId, total:Math.max(all.length, 1), documents:[...document], entries});
      this.searchDirty = false;
    };
    if (this.searchDirty) put();
    const queryTerms = searchWords(query);
    const freeText = this.rosetta && /\s/u.test(exact) && !/^[\p{N}\s]+$/u.test(exact);
    const input = {
      action: "rank", id: this.searchId, visible, scope_statistics: this.rosetta,
      words: freeText ? queryTerms.filter(term => !/^\p{N}+$/u.test(term)) : queryTerms,
    };
    let rows = engine<Array<[number, number | null]> | null>("search", input);
    if (rows === null) { put(); rows = engine<Array<[number, number | null]>>("search", input); }
    const ranked = this.rosetta ? this.discover(query, allow) : [];
    if (freeText && input.words.length && input.words.length < queryTerms.length && (rows.length || ranked.length)) {
      const textMatches = new Set(rows.map(([i]) => all[i]!));
      for (const { skill } of ranked) textMatches.add(skill);
      const withNumbers = engine<Array<[number, number | null]>>("search", { ...input, words: queryTerms });
      rows = withNumbers.filter(([i]) => textMatches.has(all[i]!));
    }
    const scored = rows.map(([i, score]) => ({skill:all[i]!, score:score ?? NaN}));
    if (rows.some(([, score]) => score === null)) scored.sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
    if (this.rosetta) {
      const scores = new Map(scored.map(({skill, score}) => [skill, score]));
      for (const {skill, score} of ranked) scores.set(skill, (scores.get(skill) ?? 0) + score);
      for (const [skill, score] of scores) {
        if (skill.name.toLowerCase() === exact) scores.set(skill, Math.max(...scores.values()) + 1);
      }
      scored.length = 0;
      for (const [skill, score] of scores) scored.push({skill, score});
      scored.sort((a,b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
    }
    const candidates = scored.slice(0, limit).map(({ skill, score }) => {
      const cut = skill.description.length > searchDescriptionChars;
      return {
        handle: skill.handle, name: skill.name, description: cut ? `${skill.description.slice(0, searchDescriptionChars - 1)}…` : skill.description,
        ...(cut ? { description_truncated: true as const } : {}), type: skill.type, category: skill.category.category, score: Math.round(score * 100) / 100,
      };
    });
    return { candidates, remaining: Math.max(0, scored.length - candidates.length) };
  }

  /** Skills per category, "unclassified" included; the digest and the catalog tool are made from this. */
  /** Every skill the caller may see, by name and the description search shows, in name order. Bounded by the vault itself. */
  library(allow: Allow = everything): Array<{ name: string; description: string }> {
    return [...this.skills.values()].filter(allow)
      .map((skill) => ({ name: skill.name, description: skill.description.slice(0, searchDescriptionChars) }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  hintLibrary(allow: Allow = everything): HintSkill[] {
    return [...this.skills.values()].filter(allow)
      .map((skill) => ({
        name: skill.name, folder: skill.folder, description: skill.description.slice(0, searchDescriptionChars), full: skill.description,
        excerpt: bodyExcerpt(skill.body, hintExcerptChars),
      }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  categoryCounts(allow: Allow = everything): Map<string, number> {
    const counts = new Map<string, number>();
    for (const skill of this.skills.values()) if (allow(skill)) counts.set(skill.category.category, (counts.get(skill.category.category) ?? 0) + 1);
    return counts;
  }

  /** The skills of one category (or "unclassified"), by name; descriptions are cut short so a whole category stays small. */
  catalog(category: string, limit: number, allow: Allow = everything, offset = 0): { category: string; total: number; offset: number; remaining: number; skills: Array<{ handle: string; name: string; description: string; source: string }> } {
    const inside = [...this.skills.values()].filter((skill) => skill.category.category === category && allow(skill))
      .sort((a, b) => a.name.localeCompare(b.name));
    const page = inside.slice(offset, offset + limit);
    return {
      category, total: inside.length, offset, remaining: Math.max(0, inside.length - offset - page.length),
      skills: page.map((skill) => ({ handle: skill.handle, name: skill.name, description: skill.description.slice(0, 140), source: skill.category.source })),
    };
  }

  /** Which vault folder and content a skill handle (or one of its resource handles) belongs to, for counting use. */
  identify(handle: string): { folder: string; hash: string } | null {
    const skill = this.skills.get(handle) ?? this.resources.get(handle)?.skill;
    return skill ? { folder: skill.folder, hash: skill.hash } : null;
  }

  describe(handle: string) {
    const skill = this.skills.get(handle);
    if (!skill) return null;
    return {
      handle, name: skill.name, description: skill.description, type: skill.type, category: skill.category.category, size: skill.body.length,
      resources: skill.resources.map(({ handle: id, path: file, size }) => ({ handle: id, path: file, size })),
    };
  }

  /**
   * The skill's instructions, its vault folder name (not a path: a harness joins it to its own vault root), its revision (the content
   * hash usage is counted by), and its files, so a skill that points at one can
   * be followed without a describe first. A skill with very many files lists the first `loadResourceCap`; describe has them all.
   */
  load(handle: string): { handle: string; name: string; folder: string; revision: string; body: string; resources: Array<{ handle: string; path: string; size: number }>; resources_total: number } | null {
    const skill = this.skills.get(handle);
    if (!skill) return null;
    return {
      handle, name: skill.name, folder: skill.folder, revision: skill.hash, body: skill.body.toString("utf8"),
      resources: skill.resources.slice(0, loadResourceCap).map(({ handle: id, path: file, size }) => ({ handle: id, path: file, size })),
      resources_total: skill.resources.length,
    };
  }

  /** Reads a listed resource; the file actually opened must be inside the skill folder (see readInside). */
  async readResource(handle: string): Promise<{ handle: string; path: string; encoding: "utf8" | "base64"; content: string } | null> {
    const found = this.resources.get(handle);
    if (!found) return null;
    const bytes = await readInside(found.skill.dir, path.join(found.skill.dir, ...found.resource.path.split("/")), maxResourceBytes);
    if (!bytes) return null;
    const text = bytes.toString("utf8");
    const binary = text.includes("�") || bytes.includes(0);
    return { handle, path: found.resource.path, encoding: binary ? "base64" : "utf8", content: binary ? bytes.toString("base64") : text };
  }
}

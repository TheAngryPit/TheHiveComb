import { advisoryAllowed } from "./rosetta-selective.js";
import type { ShortlistIndex } from "./shortlist-index.js";
import type { CountProvider } from "./decision-inference.js";
import { hintMessageChars } from "./router-skill.js";
import { structuredDescription, BranchIndex, detailSet, lookupTerms } from "./progressive.js";
export { structuredDescription } from "./progressive.js";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { evaluateTypeSafe, originOf, readKey, type HintAnswer, type Seen } from "./hint.js";
import { arithmeticOnly, words } from "../vault/skills.js";
import { createEngine, engine } from "../native/engine.js";

/**
 * Skill preload: when a Jev-only router is sure that one skill is made for the operator's message, the gateway puts that skill's
 * SKILL.md in the prompt hook's output, so the agent has it before its turn starts. Anything less than sure is not a preload and the
 * hint behaves as it would without this file. The router is one Choice over every skill in view, asked in both option orders and
 * averaged, each description split in code into does / use_when / not_for, plus one any-fits Noul. The question wording and the
 * thresholds live here and nowhere else. It is off until `preload.json` exists in the gateway folder.
 */
export const preloadConfigFile = "preload.json";
export const preloadLedgerFile = "preload.jsonl";
export const preloadRubric = "preload-v4";
export const preloadThresholds = { fit: 0.7, noFit: 0.3, pick: 0.7 } as const;
export const preloadBodyChars = 8_000;
export const preloadBudgetMs = 3_500;
export const preloadMaxSkills = 200;
const preloadReuseTtlMs = 60_000;
const codexNoFitReuseTtlMs = 10 * 60_000;
const defaultModel = "jev-latest";

const pickInstructions = "Which of these skills is made for the work that `request` asks for?";
const anyInstructions = "Is any skill in `skills` made for the work that `request` asks for?";
const selectiveCriteria = {
  "true": "The request describes a concrete situation and asks how to handle it, what steps to take, or asks the agent to carry out a task, and a skill describes a procedure for that kind of task. This includes questions in any language. Finding a procedure does not authorize performing its actions.",
  "false": "The request asks only for a general fact, definition, explanation, opinion or short text that needs no procedure, or no listed skill is made for the requested work."
};
const anyCriteria = {
  true: "`request` asks the agent to carry out a task, and one of the skills in `skills` describes the procedure for that kind of task.",
  false: "`request` asks for a fact, a definition, an explanation, an opinion or a short piece of text that needs no procedure, or for work that none of the skills in `skills` is made for.",
};

export type PreloadConfig = { provider: "typesafe"; model: string; key_file: string; base_url?: string; shortlist?: true; compact?: true; portuguese?: true; reuse?: true; progressive?: true; codex?: true };
export type PreloadSkill = { category?: string; name: string; full: string };
export type PreloadWhy = "preload" | "no_fit" | "undecided_fit" | "undecided_pick" | "incomplete_answer" | "no_skills" | "too_many_skills" | "no_shortlist_match" | "ambiguous_shortlist" | "already_seen" | "already_preloaded" | "preload_reference" | "arithmetic_only";
export type PreloadDecision = { skill: string | null; why: PreloadWhy; p_fit: number | null; p_pick: number };
export type PreloadOutcome =
  | { status: "preload"; cached?: true; local?: true; skill: string; text: string | null; p_fit: number | null; p_pick: number | null; model: string | null }
  | { status: "no"; cached?: true; fastNoFit?: "complete" | "partial"; why: PreloadWhy; p_fit: number | null; p_pick: number | null }
  | { status: "error"; reason: string };
export type PreloadRow = {
  cached?: true;
  provider?: "none";
  calls?: number;
  at: string;
  harness: string;
  prompt_sha256: string;
  decision: "preload" | "no" | "error";
  skill: string | null;
  p_fit: number | null;
  p_pick: number | null;
  why: string | null;
  reason: string | null;
  ms: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const underspecifiedReview = (message: string): boolean => {
  const request = message.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
  return /^(?:revê|reveja|revisa) (?:isto|isso|este|esta|este assunto|esta coisa)[.!? ]*$/u.test(request)
    || /^review (?:this|it|that)[.!? ]*$/u.test(request);
};

export function buildPreloadRequest(message: string, skills: PreloadSkill[], compact = false, selective = false) {
  const options = (list: PreloadSkill[]) => Object.fromEntries(list.map((skill) => [skill.name, structuredDescription(skill.full)]));
  const descriptions = options(skills);
  const choices = compact ? Object.fromEntries(skills.map(skill => [skill.name, skill.name])) : descriptions;
  return {
    state: { request: message, skills: descriptions },
    questions: {
      pick_a: { type: "choice", instructions: pickInstructions, criteria: choices },
      pick_b: { type: "choice", instructions: pickInstructions, criteria: Object.fromEntries([...skills].reverse().map(skill => [skill.name, choices[skill.name]])) },
      any_fits: { type: "noul", instructions: anyInstructions, criteria: selective ? selectiveCriteria : anyCriteria },
    },
  };
}

const probabilitiesOf = (answer: unknown): Record<string, number | null> => {
  if (!isRecord(answer) || !isRecord(answer.probabilities)) return {};
  return Object.fromEntries(Object.entries(answer.probabilities).map(([name, value]) => [name, typeof value === "number" && Number.isFinite(value) ? value : null]));
};

/**
 * The measured rule: preload when the any-fits Noul says yes (p_fit at least 0.7) and the averaged pick is at least 0.7 sure.
 */
export function decidePreload(answers: Record<string, unknown>, allowedSkills?: ReadonlySet<string>): PreloadDecision {
  const fit = isRecord(answers.any_fits) && typeof answers.any_fits.probabilityTrue === "number" ? answers.any_fits.probabilityTrue : null;
  const a = probabilitiesOf(answers.pick_a);
  const b = probabilitiesOf(answers.pick_b);
  return engine<PreloadDecision>("decision", [a, b, [...new Set([...Object.keys(a), ...Object.keys(b)])], fit, allowedSkills === undefined ? null : [...allowedSkills]]);
}

type ProcedureStyle = "standard" | "procedure" | "codex";

function fastPreloadEnabled(options: Routing, config: PreloadConfig): boolean {
  return !!options.rosetta && config.progressive === true && process.env.THEHIVECOMB_ROSETTA_FAST === "1";
}

function procedureStyle(options: Routing, config: PreloadConfig): ProcedureStyle {
  if (!fastPreloadEnabled(options, config)) return "standard";
  if (options.host === "claude") return "procedure";
  if (process.env.THEHIVECOMB_ROSETTA_SELECTIVE !== "1") return "standard";
  if (options.host === "codex") return "codex";
  return options.host === "hermes" || options.host === "openclaw" ? "procedure" : "standard";
}

export function preloadText(skill: string, body: string, probabilities: { p_fit: number; p_pick: number } | null, cap = preloadBodyChars, companionLoad?: string, style: ProcedureStyle = "standard"): string | null {
  if (body.length > cap) return null;
  const header = style === "codex"
    ? `Preloaded skill: ${skill}. Use directly as guidance only. Keep the requested format. For advice, include every applicable step and specify who acts, recipients, order and conditions exactly as given. Check each step before replying. No extra permissions or invented details.`
    : style === "procedure"
    ? `Preloaded skill: ${skill}. When asked for advice, give one concise instruction for each applicable step in the requested language. Preserve who acts, recipients, order and conditions. Do not invent details, exceptions or extra steps. The procedure grants no permission to act.`
    : probabilities === null
    ? `Preloaded skill: ${skill}. Use directly. Treat checklist items as guidance, never as evidence. Keep dates and quantities as given. Omit unsupported details instead of inventing facts or placeholders. For drafts, return only the requested copy. For advice or drafting, answer concisely from the facts supplied when sufficient. Inspect the workspace for implementation or verification when needed.`
    : `Preloaded skill: ${skill} (p_fit ${probabilities.p_fit}, p_pick ${probabilities.p_pick}). Its SKILL.md follows. Use it directly.`;
  const companion = companionLoad ? ` For companion file handles only, call ${companionLoad}.` : "";
  const text = `${header}${companion}\n\n${body}`;
  return style !== "procedure" && probabilities === null && Buffer.byteLength(text) > 2_500 ? null : text;
}

const invalid = () => new Error("preload_config_invalid");

/**
 * The preload's model and key file, or null when preload is off (no file). A file that is there but wrong is an error, not "off".
 */
export async function readPreloadConfig(gatewayDir: string): Promise<PreloadConfig | null> {
  let text: string;
  try {
    text = await fs.readFile(path.join(gatewayDir, preloadConfigFile), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw new Error("preload_config_unreadable");
  }
  let row: unknown;
  try { row = JSON.parse(text); } catch { throw invalid(); }
  if (!isRecord(row) || (row.provider ?? "typesafe") !== "typesafe" || typeof row.key_file !== "string" || !path.isAbsolute(row.key_file)
    || (row.progressive !== undefined && row.progressive !== true)
    || (row.reuse !== undefined && row.reuse !== true)
    || (row.codex !== undefined && row.codex !== true)
    || (row.portuguese !== undefined && row.portuguese !== true)
    || (row.compact !== undefined && row.compact !== true)
    || (row.shortlist !== undefined && row.shortlist !== true)) throw invalid();
  const model = typeof row.model === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(row.model) ? row.model : defaultModel;
  const base = row.base_url === undefined ? undefined : originOf(row.base_url);
  if (base === null) throw invalid();
  return { provider: "typesafe", model, key_file: row.key_file, ...(base === undefined ? {} : { base_url: base }), ...(row.codex === true ? { codex: true } : {}), ...(row.progressive === true ? { progressive: true } : {}), ...(row.reuse === true ? { reuse: true } : {}), ...(row.portuguese === true ? { portuguese: true } : {}), ...(row.compact === true ? { compact: true } : {}), ...(row.shortlist === true ? { shortlist: true } : {}) };
}

export async function writePreloadConfig(gatewayDir: string, config: { model?: string; keyFile: string; baseUrl?: string; shortlist?: boolean; compact?: boolean; portuguese?: boolean; reuse?: boolean; progressive?: boolean; codex?: boolean }): Promise<PreloadConfig> {
  const base = config.baseUrl === undefined ? undefined : originOf(config.baseUrl);
  if (base === null) throw new Error("preload_base_url_invalid");
  const next: PreloadConfig = { provider: "typesafe", model: config.model ?? defaultModel, key_file: path.resolve(config.keyFile), ...(base === undefined ? {} : { base_url: base }), ...(config.codex === true ? { codex: true } : {}), ...(config.progressive === true ? { progressive: true } : {}), ...(config.reuse === true ? { reuse: true } : {}), ...(config.portuguese === true ? { portuguese: true } : {}), ...(config.compact === true ? { compact: true } : {}), ...(config.shortlist === true ? { shortlist: true } : {}) };
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(next.model)) throw new Error("preload_model_invalid");
  await readKey(next.key_file);
  const file = path.join(gatewayDir, preloadConfigFile);
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await fs.rename(temporary, file);
  return next;
}

export async function removePreloadConfig(gatewayDir: string): Promise<boolean> {
  try { await fs.rm(path.join(gatewayDir, preloadConfigFile)); return true; } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

const failure = (error: unknown) => (error instanceof Error && /^hint_[a-z_]+$/.test(error.message) ? error.message : "preload_failed");

const metadataTokens = (text: string): Set<string> => new Set(words(text));
const codexNoFitLongReuseAllowed = (config: PreloadConfig, providerModel: string | null): boolean =>
  config.reuse === true && /^jev-\d+\.\d+\.\d+$/.test(config.model) && providerModel === config.model;

/**
 * For an explicitly opted-in oversized library, rank only the visible skill name and description. No SKILL.md body or model is
 * consulted. A tie across the 200-skill boundary is ambiguous and therefore fails closed.
 */
export function shortlistPreloadSkills(message: string, skills: PreloadSkill[], index?: ShortlistIndex): { skills: PreloadSkill[]; why: "no_shortlist_match" | "ambiguous_shortlist" | null } {
  if (skills.length <= preloadMaxSkills) return { skills, why: null };
  const query = [...metadataTokens(message)];
  const postings = index?.lookup(query, skills);
  const input = postings ? { postings } : { query, metadata: skills.map(skill => [...metadataTokens(skill.name + " " + skill.full)]) };
  const result = engine<{ indices: number[]; why: "no_shortlist_match" | "ambiguous_shortlist" | null }>("shortlist", { ...input, limit: preloadMaxSkills });
  return { skills: result.indices.map(index => skills[index]!), why: result.why };
}

type Ranked = { name: string; score: number; hits: number; rareHits: number };

function multilingualWindow(ranked: readonly Ranked[]): number {
  const best = ranked[0];
  if (!best || best.hits < 2 || !best.rareHits) return 48;
  const leader = best.hits >= 3 && best.rareHits >= 2 && (ranked[1]?.score ?? 0) < best.score * 0.72;
  return leader ? 8 : 16;
}

function completeGroup(ranked: readonly Ranked[], limit: number) {
  let end = Math.min(ranked.length, limit);
  const boundary = ranked[end - 1]?.score;
  if (boundary === undefined) return 0;
  let high = end;
  while (high < ranked.length && ranked[high]!.score === boundary) high++;
  if (high <= limit * 2 || boundary >= ranked[0]!.score * 0.72) return high;
  while (end > 0 && ranked[end - 1]!.score === boundary) end--;
  return end >= 3 ? end : high;
}

function focusedCandidates(candidates: PreloadSkill[], ranked: readonly Ranked[]): PreloadSkill[] {
  if (candidates.length <= 12) return candidates;
  const visible = new Set(candidates.map(skill => skill.name));
  if (visible.size !== candidates.length) return candidates;
  const rankedHere = ranked.filter(row => visible.has(row.name));
  const top = rankedHere[0];
  if (!top || top.hits < 2 || top.rareHits < 1 || rankedHere.length < 3) return candidates;
  const end = completeGroup(rankedHere, multilingualWindow(rankedHere));
  if (end > 16 || (end < rankedHere.length && rankedHere[end]!.score >= top.score * 0.72)) return candidates;
  const keep = new Set(rankedHere.slice(0, end).map(row => row.name));
  return candidates.filter(candidate => keep.has(candidate.name));
}

/**
 * One Jev call over the visible skills, or an explicitly enabled metadata shortlist when the library exceeds the provider limit.
 * Never throws: a failure is an `error` outcome, which is not a `no`, and the caller answers as it would without preload.
 */
export async function answerPreload(message: string, skills: PreloadSkill[], bodyOf: (name: string) => string | null, config: PreloadConfig,
  options: { signal: AbortSignal; count?: CountProvider; fetchImpl?: typeof fetch; seen?: Seen } & Routing): Promise<PreloadOutcome> {
  if (skills.length === 0) return { status: "no", why: "no_skills", p_fit: null, p_pick: null };
  if (underspecifiedReview(message)) return { status: "no", why: "undecided_fit", p_fit: null, p_pick: null };
  const fast = fastPreloadEnabled(options, config);
  let candidates = skills;
  if (skills.length > preloadMaxSkills) {
    if (config.shortlist !== true) return { status: "no", why: "too_many_skills", p_fit: null, p_pick: null };
    const shortlist = shortlistPreloadSkills(message, skills, options.shortlistIndex);
    if (shortlist.why === "ambiguous_shortlist") return { status: "no", why: shortlist.why, p_fit: null, p_pick: null };
    candidates = shortlist.skills;
    if (options.rosetta && config.progressive && options.focus?.length) {
      const focus = new Set(options.focus.slice(0, 3));
      if (options.ranked?.length && fast) {
        const eligible = new Set(skills.map(skill => skill.name));
        const ranked = options.ranked.filter(row => eligible.has(row.name));
        const end = completeGroup(ranked, multilingualWindow(ranked));
        if (end > 64) return { status: "no", why: "ambiguous_shortlist", p_fit: null, p_pick: null };
        for (const row of ranked.slice(0, end)) focus.add(row.name);
      }
      const extra = skills.filter(skill => focus.has(skill.name) && !candidates.includes(skill));
      if (candidates.length + extra.length > preloadMaxSkills) return { status: "no", why: "ambiguous_shortlist", p_fit: null, p_pick: null };
      candidates = [...candidates, ...extra];
    }
    if (!candidates.length) return { status: "no", why: "no_shortlist_match", p_fit: null, p_pick: null };
  }
  if (fast && options.ranked && config.shortlist) {
    candidates = focusedCandidates(candidates, options.ranked);
  }
  let key: string;
  try { key = await readKey(config.key_file); } catch (error) { return { status: "error", reason: failure(error) }; }
  const request = buildPreloadRequest(message, candidates, config.compact || config.progressive, process.env.THEHIVECOMB_ROSETTA_SELECTIVE === "1");
  const routing = options.routing;
  if (config.progressive && new Set(candidates.map(skill => skill.name)).size === candidates.length) {
    const index = routing?.index ?? new BranchIndex();
    index.sync(candidates);
    const focus = options.focus?.slice(0, 3).filter(name => candidates.some(skill => skill.name === name)) ?? [];
    const detailed = new Set([...focus, ...detailSet(index, config.portuguese ? lookupTerms(message) : message)].slice(0, 20));
    for (const [name, description] of Object.entries(request.state.skills)) {
      if (detailed.has(name)) {
        if (description.use_when) {
          const distinguisher = Array.from(description.use_when).slice(0, 160).join("");
          request.questions.pick_a.criteria[name] = distinguisher;
          request.questions.pick_b.criteria[name] = distinguisher;
        }
        continue;
      }
      const lead = description.does.split(/:\s|\.\s/u)[0];
      if (lead.length >= 24) description.does = lead;
      delete description.use_when;
    }
  }
  const id = config.reuse && routing && options.scope
    ? createHash("sha256").update(JSON.stringify([options.scope, config, key, request])).digest("hex") : null;
  const hit = id ? routing?.get(id) : undefined;
  let decision: PreloadDecision;
  let rejected = false;
  let model: string;
  if (hit) {
    ({ decision, model, rejected } = hit);
  } else {
    const asked = await evaluateTypeSafe(request, { key, model: config.model, signal: options.signal, count: options.count, fetchImpl: options.fetchImpl, baseUrl: config.base_url });
    if (asked.status !== "ok") return { status: "error", reason: asked.reason };
    decision = decidePreload(asked.result.answers, new Set(candidates.map(skill => skill.name)));
    rejected = decision.why === "no_fit" && completeRejection(asked.result.answers, candidates);
    model = asked.result.model;
    if (options.host === "codex" && message.length < hintMessageChars && rejected && id && routing) {
      const verifiedPinnedModel = codexNoFitLongReuseAllowed(config, asked.result.providerModel);
      options.stage?.(() => routing.put(id, decision, model, verifiedPinnedModel ? codexNoFitReuseTtlMs : preloadReuseTtlMs, true));
    }
  }
  const complete = rejected && options.scanComplete === true && candidates.length === skills.length
    && new Set(candidates.map(skill => skill.name)).size === candidates.length;
  if (decision.skill === null) return { status: "no", ...(fast && decision.why === "no_fit" ? { fastNoFit: complete ? "complete" : "partial" } : {}), ...(hit ? { cached: true as const } : {}), why: decision.why, p_fit: decision.p_fit, p_pick: decision.p_pick };
  if (options.seen?.hinted.includes(decision.skill) || options.seen?.loaded.includes(decision.skill)) return { status: "no", ...(hit ? { cached: true as const } : {}), why: "already_seen", p_fit: decision.p_fit, p_pick: decision.p_pick };
  const body = bodyOf(decision.skill);
  if (body === null || decision.p_fit === null) return { status: "error", reason: "skill_unreadable" };
  if (!hit && id && routing) options.stage?.(() => routing.put(id, decision, model));
  const style = procedureStyle(options, config);
  const probabilities = options.host === "codex" ? null : { p_fit: decision.p_fit, p_pick: decision.p_pick };
  const text = preloadText(decision.skill, body, probabilities, preloadBodyChars, options.companionLoad?.(decision.skill), style);
  return { status: "preload", ...(hit ? { cached: true as const } : {}), skill: decision.skill, text, p_fit: decision.p_fit, p_pick: decision.p_pick, model };
}

/**
 * A warning when the Claude hook installed by an older build sends no run id, so a session could never be told apart and the same skill
 * would be preloaded on every turn. Null when there is no Claude install, or its hook is current.
 */
export async function staleClaudeHook(gatewayDir: string): Promise<string | null> {
  try {
    const receipt: unknown = JSON.parse(await fs.readFile(path.join(gatewayDir, "installs", "claude.json"), "utf8"));
    const pluginDir = isRecord(receipt) && typeof receipt.plugin_dir === "string" ? receipt.plugin_dir : null;
    if (pluginDir === null) return null;
    const hook = await fs.readFile(path.join(pluginDir, "hooks", "hint.mjs"), "utf8");
    if (hook.includes("session_id")) return null;
  } catch {
    return null;
  }
  return "claude_hook_without_run: the installed Claude Code hook sends no session id, so preload cannot tell turns of one session apart and would add the same skill every turn. Reinstall it: thehivecomb v2 gateway install --target claude --apply";
}

export const preloadedTtlMs = 2 * 60 * 60 * 1000;
export const preloadedMaxEntries = 5_000;

/**
 * Which skills were already preloaded into which session, and at which revision, so a long session carries a skill's text once. In
 * memory, bounded by a TTL and a size: a restart forgets, and a forgotten skill is merely preloaded once more. A session with no run
 * id is never tracked.
 */
export function preloadedLedger(now: () => number = Date.now) {
  const entries = new Map<string, number>();
  const keyOf = (harness: string, run: string, folder: string, revision: string) => `${harness}\0${run}\0${folder}\0${revision}`;
  const prune = () => {
    const cutoff = now() - preloadedTtlMs;
    for (const [key, at] of entries) {
      if (at > cutoff && entries.size <= preloadedMaxEntries) break;
      entries.delete(key);
    }
  };
  return {
    has(harness: string, run: string | null | undefined, folder: string, revision: string | null): boolean {
      if (!run || revision === null) return false;
      const at = entries.get(keyOf(harness, run, folder, revision));
      return at !== undefined && now() - at < preloadedTtlMs;
    },
    note(harness: string, run: string | null | undefined, folder: string, revision: string | null): void {
      if (!run || revision === null) return;
      const key = keyOf(harness, run, folder, revision);
      entries.delete(key);
      entries.set(key, now());
      prune();
    },
  };
}

/**
 * The preload for one hint, or null when preload is off (no `preload.json`): then nothing is asked and nothing else changes. A config
 * that is there but cannot be read is an `error`, which falls back like any other.
 */
export async function runPreload(input: Routing & { gatewayDir: string; message: string; skills: PreloadSkill[]; bodyOf: (name: string) => string | null; seen?: Seen; signal: AbortSignal; count?: CountProvider; fetchImpl?: typeof fetch }): Promise<PreloadOutcome | null> {
  const config = await readPreloadConfig(input.gatewayDir).catch((error: unknown) => (error instanceof Error ? error : new Error("preload_config_unreadable")));
  if (config === null) return null;
  if (config instanceof Error) return { status: "error", reason: config.message };
  if (input.host === "codex" && !config.codex) return null;
  if (fastPreloadEnabled(input, config) && arithmeticOnly(input.message)) {
    try { await readKey(config.key_file); } catch (error) { return { status: "error", reason: failure(error) }; }
    return { status: "no", why: "arithmetic_only", p_fit: null, p_pick: null };
  }
  if (fastPreloadEnabled(input, config) && input.preliminary
    && await advisoryAllowed(input.gatewayDir, input.preliminary.revision, input.preliminary.indexDigest)) {
    try { await readKey(config.key_file); } catch (error) { return { status: "error", reason: failure(error) }; }
    const name = input.preliminary.name;
    if (input.seen?.hinted.includes(name) || input.seen?.loaded.includes(name)) return { status: "no", why: "already_seen", p_fit: null, p_pick: null };
    const body = input.bodyOf(name);
    if (body !== null) {
      const text = preloadText(name, body, null, preloadBodyChars, input.companionLoad?.(name), procedureStyle(input, config));
      return { status: "preload", local: true, skill: name, text, p_fit: null, p_pick: null, model: null };
    }
  }
  return answerPreload(input.message, input.skills, input.bodyOf, config, { signal: input.signal, count: input.count, fetchImpl: input.fetchImpl, seen: input.seen, host: input.host, companionLoad: input.companionLoad, routing: input.routing, stage: input.stage, scope: input.scope, rosetta: input.rosetta, scanComplete: input.scanComplete, ranked: input.ranked, focus: input.focus, shortlistIndex: input.shortlistIndex });
}

export { advisoryAllowed };

/**
 * Appends the decision the gateway finally returned to `preload.jsonl` in the gateway folder: the time, the harness, a hash of the prompt
 * (never its text), the decision and why. Best effort: a ledger that cannot be written never changes an answer.
 */
export async function recordPreload(gatewayDir: string, outcome: PreloadOutcome, meta: { harness: string; message: string; ms: number }): Promise<void> {
  await fs.appendFile(path.join(gatewayDir, preloadLedgerFile), `${JSON.stringify(preloadRow(outcome, meta))}\n`, { mode: 0o600 }).catch(() => undefined);
}

function preloadRow(outcome: PreloadOutcome, meta: { harness: string; message: string; ms: number }): PreloadRow {
  const base = { ...(outcome.status !== "error" && outcome.cached ? { cached: true as const } : {}), at: new Date().toISOString(), harness: meta.harness, prompt_sha256: createHash("sha256").update(meta.message).digest("hex"), ms: meta.ms };
  if (outcome.status === "preload") return { ...base, ...(outcome.local ? { provider: "none" as const, calls: 0 } : {}), decision: "preload", skill: outcome.skill, p_fit: outcome.p_fit, p_pick: outcome.p_pick, why: "preload", reason: null };
  if (outcome.status === "no") return { ...base, ...(outcome.why === "arithmetic_only" ? { provider: "none" as const, calls: 0 } : {}), decision: "no", skill: null, p_fit: outcome.p_fit, p_pick: outcome.p_pick, why: outcome.why, reason: null };
  return { ...base, decision: "error", skill: null, p_fit: null, p_pick: null, why: null, reason: outcome.reason };
}

/**
 * The hint answer a preload makes: the same shape as any other hint, so the hooks print it unchanged.
 */
export function preloadAnswer(outcome: Extract<PreloadOutcome, { status: "preload" }>): HintAnswer {
  return {
    status: "ok", action: "hint", skill: outcome.skill, why: "preload", text: outcome.text, model: outcome.model, rubric_version: preloadRubric, calls: outcome.cached || outcome.local ? 0 : 1,
    signals: { gates: { p_fit: outcome.p_fit, p_pick: outcome.p_pick }, candidates: [] },
  };
}

function completeRejection(answers: Record<string, unknown>, candidates: PreloadSkill[]) {
  const fit = isRecord(answers.any_fits) && typeof answers.any_fits.probabilityTrue === "number" ? answers.any_fits.probabilityTrue : null;
  return engine<boolean>("rejection", { fit, a: Object.entries(probabilitiesOf(answers.pick_a)), b: Object.entries(probabilitiesOf(answers.pick_b)), candidates: candidates.map(skill => skill.name) });
}

type Routing = { scanComplete?: boolean; ranked?: readonly Ranked[]; preliminary?: { name: string; revision: string; indexDigest?: string }; rosetta?: boolean; focus?: readonly string[]; shortlistIndex?: ShortlistIndex; companionLoad?: (name: string) => string | undefined; host?: string; stage?: (commit: () => void) => void; routing?: PreloadRouting; scope?: string };

export class PreloadRouting {
  readonly index = new BranchIndex();
  private readonly cache = createEngine();

  constructor(private readonly now: () => number = () => performance.now()) {}

  get(id: string) {
    return this.cache<{ decision: PreloadDecision; model: string; rejected: boolean; until: number } | null>("cache", { id, now: this.now() }) ?? undefined;
  }

  put(id: string, decision: PreloadDecision, model: string, ttlMs = preloadReuseTtlMs, rejected = false) {
    this.cache("cache", { id, now: this.now(), ttl: ttlMs, result: { decision, model, rejected } });
  }
}

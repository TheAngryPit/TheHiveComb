import { hintMessageChars } from "./router-skill.js";
import { structuredDescription, BranchIndex, detailSet, lookupTerms } from "./progressive.js";
export { structuredDescription } from "./progressive.js";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { evaluateTypeSafe, originOf, readKey, type HintAnswer, type Seen } from "./hint.js";
import { words } from "../vault/skills.js";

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
const preloadReuseMaxEntries = 128;
const defaultModel = "jev-latest";

const pickInstructions = "Which of these skills is made for the work that `request` asks for?";
const anyInstructions = "Is any skill in `skills` made for the work that `request` asks for?";
const anyCriteria = {
  true: "`request` asks the agent to carry out a task, and one of the skills in `skills` describes the procedure for that kind of task.",
  false: "`request` asks for a fact, a definition, an explanation, an opinion or a short piece of text that needs no procedure, or for work that none of the skills in `skills` is made for.",
};

export type PreloadConfig = { provider: "typesafe"; model: string; key_file: string; base_url?: string; shortlist?: true; compact?: true; portuguese?: true; reuse?: true; progressive?: true; codex?: true };
export type PreloadSkill = { category?: string; name: string; full: string };
export type PreloadWhy = "preload" | "no_fit" | "undecided_fit" | "undecided_pick" | "incomplete_answer" | "no_skills" | "too_many_skills" | "no_shortlist_match" | "ambiguous_shortlist" | "already_seen" | "already_preloaded";
export type PreloadDecision = { skill: string | null; why: PreloadWhy; p_fit: number | null; p_pick: number };
export type PreloadOutcome =
  | { status: "preload"; cached?: true; skill: string; text: string; p_fit: number; p_pick: number; model: string }
  | { status: "no"; cached?: true; why: PreloadWhy; p_fit: number | null; p_pick: number | null }
  | { status: "error"; reason: string };
export type PreloadRow = {
  cached?: true;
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
const round = (value: number) => Math.round(value * 1000) / 1000;

const underspecifiedReview = (message: string): boolean => {
  const request = message.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
  return /^(?:revê|reveja|revisa) (?:isto|isso|este|esta|este assunto|esta coisa)[.!? ]*$/u.test(request)
    || /^review (?:this|it|that)[.!? ]*$/u.test(request);
};

export function buildPreloadRequest(message: string, skills: PreloadSkill[], compact = false) {
  const options = (list: PreloadSkill[]) => Object.fromEntries(list.map((skill) => [skill.name, structuredDescription(skill.full)]));
  const descriptions = options(skills);
  const choices = compact ? Object.fromEntries(skills.map(skill => [skill.name, skill.name])) : descriptions;
  return {
    state: { request: message, skills: descriptions },
    questions: {
      pick_a: { type: "choice", instructions: pickInstructions, criteria: choices },
      pick_b: { type: "choice", instructions: pickInstructions, criteria: Object.fromEntries([...skills].reverse().map(skill => [skill.name, choices[skill.name]])) },
      any_fits: { type: "noul", instructions: anyInstructions, criteria: anyCriteria },
    },
  };
}

const probabilitiesOf = (answer: unknown): Record<string, number> => {
  if (!isRecord(answer) || !isRecord(answer.probabilities)) return {};
  return Object.fromEntries(Object.entries(answer.probabilities).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
};

/**
 * The measured rule: preload when the any-fits Noul says yes (p_fit at least 0.7) and the averaged pick is at least 0.7 sure.
 */
export function decidePreload(answers: Record<string, unknown>, allowedSkills?: ReadonlySet<string>): PreloadDecision {
  const a = probabilitiesOf(answers.pick_a);
  const b = probabilitiesOf(answers.pick_b);
  if (allowedSkills !== undefined) {
    const allowedTop = Math.max(0, ...[...allowedSkills].map((name) => ((a[name] ?? 0) + (b[name] ?? 0)) / 2));
    const outsideTop = Math.max(0, ...[...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter((name) => !allowedSkills.has(name)).map((name) => ((a[name] ?? 0) + (b[name] ?? 0)) / 2));
    if (outsideTop > allowedTop) {
      const fit = isRecord(answers.any_fits) && typeof answers.any_fits.probabilityTrue === "number" ? answers.any_fits.probabilityTrue : null;
      return { skill: null, why: "incomplete_answer", p_fit: fit === null ? null : round(fit), p_pick: round(outsideTop) };
    }
  }
  const names = allowedSkills === undefined ? [...new Set([...Object.keys(a), ...Object.keys(b)])]
    : [...allowedSkills].filter((name) => name in a || name in b);
  const averaged = names.map((name): [string, number] => [name, ((a[name] ?? 0) + (b[name] ?? 0)) / 2]).sort((x, y) => y[1] - x[1]);
  const top = averaged[0];
  const fit = isRecord(answers.any_fits) && typeof answers.any_fits.probabilityTrue === "number" ? answers.any_fits.probabilityTrue : null;
  const base = { p_fit: fit === null ? null : round(fit), p_pick: round(top?.[1] ?? 0) };
  if (top === undefined || fit === null) return { ...base, skill: null, why: "incomplete_answer" };
  if (fit < preloadThresholds.noFit) return { ...base, skill: null, why: "no_fit" };
  if (fit < preloadThresholds.fit) return { ...base, skill: null, why: "undecided_fit" };
  if (top[1] < preloadThresholds.pick) return { ...base, skill: null, why: "undecided_pick" };
  return { ...base, skill: top[0], why: "preload" };
}

/**
 * What the hook carries for a preload: one header line naming the skill, then the skill's SKILL.md cut at `cap` characters.
 */
export function preloadText(skill: string, body: string, probabilities: { p_fit: number; p_pick: number } | null, cap = preloadBodyChars): string {
  const header = probabilities === null
    ? `Preloaded skill: ${skill}. ${body.length > cap ? "Partial instructions." : "Use directly without reloading."} For advice or drafting, answer concisely from the facts supplied when sufficient. Inspect the workspace for implementation or verification when needed.`
    : `Preloaded skill: ${skill} (p_fit ${probabilities.p_fit}, p_pick ${probabilities.p_pick}). Its SKILL.md follows: use it as if you had loaded it from the skill vault, with no search or load needed.`;
  const text = body.length > cap ? `${body.slice(0, cap)}\n\n[Preload cut at ${cap} of ${body.length} characters: load the skill from the vault for the rest.]` : body;
  return `${header}\n\n${text}`;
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
export function shortlistPreloadSkills(message: string, skills: PreloadSkill[]): { skills: PreloadSkill[]; why: "no_shortlist_match" | "ambiguous_shortlist" | null } {
  if (skills.length <= preloadMaxSkills) return { skills, why: null };
  const query = metadataTokens(message);
  if (query.size === 0) return { skills: [], why: "no_shortlist_match" };
  const ranked = skills.map((skill, index) => {
    const metadata = metadataTokens(`${skill.name} ${skill.full}`);
    let score = 0;
    for (const token of query) if (metadata.has(token)) score++;
    return { skill, index, score };
  }).filter((row) => row.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
  if (ranked.length === 0) return { skills: [], why: "no_shortlist_match" };
  if (ranked.length > preloadMaxSkills && ranked[preloadMaxSkills - 1]!.score === ranked[preloadMaxSkills]!.score) {
    return { skills: [], why: "ambiguous_shortlist" };
  }
  return { skills: ranked.slice(0, preloadMaxSkills).map((row) => row.skill), why: null };
}

/**
 * One Jev call over the visible skills, or an explicitly enabled metadata shortlist when the library exceeds the provider limit.
 * Never throws: a failure is an `error` outcome, which is not a `no`, and the caller answers as it would without preload.
 */
export async function answerPreload(message: string, skills: PreloadSkill[], bodyOf: (name: string) => string | null, config: PreloadConfig,
  options: { signal: AbortSignal; fetchImpl?: typeof fetch; seen?: Seen } & Routing): Promise<PreloadOutcome> {
  if (skills.length === 0) return { status: "no", why: "no_skills", p_fit: null, p_pick: null };
  if (underspecifiedReview(message)) return { status: "no", why: "undecided_fit", p_fit: null, p_pick: null };
  let candidates = skills;
  if (skills.length > preloadMaxSkills) {
    if (config.shortlist !== true) return { status: "no", why: "too_many_skills", p_fit: null, p_pick: null };
    const shortlist = shortlistPreloadSkills(message, skills);
    if (shortlist.why !== null) return { status: "no", why: shortlist.why, p_fit: null, p_pick: null };
    candidates = shortlist.skills;
  }
  let key: string;
  try { key = await readKey(config.key_file); } catch (error) { return { status: "error", reason: failure(error) }; }
  const request = buildPreloadRequest(message, candidates, config.compact || config.progressive);
  const routing = options.routing;
  if (config.progressive && new Set(candidates.map(skill => skill.name)).size === candidates.length) {
    const index = routing?.index ?? new BranchIndex();
    index.sync(candidates);
    const detailed = detailSet(index, config.portuguese ? lookupTerms(message) : message);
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
  let model: string;
  if (hit) {
    ({ decision, model } = hit);
  } else {
    const asked = await evaluateTypeSafe(request, { key, model: config.model, signal: options.signal, fetchImpl: options.fetchImpl, baseUrl: config.base_url });
    if (asked.status !== "ok") return { status: "error", reason: asked.reason };
    decision = decidePreload(asked.result.answers, new Set(candidates.map(skill => skill.name)));
    model = asked.result.model;
    if (options.host === "codex" && message.length < hintMessageChars && decision.why === "no_fit" && id && routing && completeRejection(asked.result.answers, candidates)) {
      const verifiedPinnedModel = codexNoFitLongReuseAllowed(config, asked.result.providerModel);
      options.stage?.(() => routing.put(id, decision, model, verifiedPinnedModel ? codexNoFitReuseTtlMs : preloadReuseTtlMs));
    }
  }
  if (decision.skill === null) return { status: "no", ...(hit ? { cached: true as const } : {}), why: decision.why, p_fit: decision.p_fit, p_pick: decision.p_pick };
  if (options.seen?.hinted.includes(decision.skill) || options.seen?.loaded.includes(decision.skill)) return { status: "no", why: "already_seen", p_fit: decision.p_fit, p_pick: decision.p_pick };
  const body = bodyOf(decision.skill);
  if (body === null || decision.p_fit === null) return { status: "error", reason: "skill_unreadable" };
  if (!hit && id && routing) options.stage?.(() => routing.put(id, decision, model));
  return { status: "preload", ...(hit ? { cached: true as const } : {}), skill: decision.skill, text: preloadText(decision.skill, body, options.host === "codex" ? null : { p_fit: decision.p_fit, p_pick: decision.p_pick }), p_fit: decision.p_fit, p_pick: decision.p_pick, model };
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
export async function runPreload(input: Routing & { gatewayDir: string; message: string; skills: PreloadSkill[]; bodyOf: (name: string) => string | null; seen?: Seen; signal: AbortSignal; fetchImpl?: typeof fetch }): Promise<PreloadOutcome | null> {
  const config = await readPreloadConfig(input.gatewayDir).catch((error: unknown) => (error instanceof Error ? error : new Error("preload_config_unreadable")));
  if (config === null) return null;
  if (config instanceof Error) return { status: "error", reason: config.message };
  if (input.host === "codex" && !config.codex) return null;
  return answerPreload(input.message, input.skills, input.bodyOf, config, { signal: input.signal, fetchImpl: input.fetchImpl, seen: input.seen, host: input.host, routing: input.routing, stage: input.stage, scope: input.scope });
}

/**
 * Appends the decision the gateway finally returned to `preload.jsonl` in the gateway folder: the time, the harness, a hash of the prompt
 * (never its text), the decision and why. Best effort: a ledger that cannot be written never changes an answer.
 */
export async function recordPreload(gatewayDir: string, outcome: PreloadOutcome, meta: { harness: string; message: string; ms: number }): Promise<void> {
  await fs.appendFile(path.join(gatewayDir, preloadLedgerFile), `${JSON.stringify(preloadRow(outcome, meta))}\n`, { mode: 0o600 }).catch(() => undefined);
}

function preloadRow(outcome: PreloadOutcome, meta: { harness: string; message: string; ms: number }): PreloadRow {
  const base = { ...(outcome.status !== "error" && outcome.cached ? { cached: true as const } : {}), at: new Date().toISOString(), harness: meta.harness, prompt_sha256: createHash("sha256").update(meta.message).digest("hex"), ms: meta.ms };
  if (outcome.status === "preload") return { ...base, decision: "preload", skill: outcome.skill, p_fit: outcome.p_fit, p_pick: outcome.p_pick, why: "preload", reason: null };
  if (outcome.status === "no") return { ...base, decision: "no", skill: null, p_fit: outcome.p_fit, p_pick: outcome.p_pick, why: outcome.why, reason: null };
  return { ...base, decision: "error", skill: null, p_fit: null, p_pick: null, why: null, reason: outcome.reason };
}

/**
 * The hint answer a preload makes: the same shape as any other hint, so the hooks print it unchanged.
 */
export function preloadAnswer(outcome: Extract<PreloadOutcome, { status: "preload" }>): HintAnswer {
  return {
    status: "ok", action: "hint", skill: outcome.skill, why: "preload", text: outcome.text, model: outcome.model, rubric_version: preloadRubric, calls: outcome.cached ? 0 : 1,
    signals: { gates: { p_fit: outcome.p_fit, p_pick: outcome.p_pick }, candidates: [] },
  };
}

function completeRejection(answers: Record<string, unknown>, candidates: PreloadSkill[]) {
  const fit = isRecord(answers.any_fits) ? answers.any_fits.probabilityTrue : null;
  if (typeof fit !== "number" || !(fit >= 0 && fit < preloadThresholds.noFit)) return false;
  return [answers.pick_a, answers.pick_b].every(answer => {
    const votes = probabilitiesOf(answer);
    return Object.keys(votes).length === candidates.length && candidates.every(({ name }) => {
      const p = votes[name];
      return p !== undefined && p >= 0 && p <= 1;
    });
  });
}

type Routing = { host?: string; stage?: (commit: () => void) => void; routing?: PreloadRouting; scope?: string };

export class PreloadRouting {
  readonly index = new BranchIndex();
  private entries = new Map<string, { decision: PreloadDecision; model: string; until: number }>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  get(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    if (this.now() >= entry.until) {
      this.entries.delete(id);
      return undefined;
    }
    return entry;
  }

  put(id: string, decision: PreloadDecision, model: string, ttlMs = preloadReuseTtlMs) {
    const now = this.now();
    for (const [key, entry] of this.entries) if (now >= entry.until) this.entries.delete(key);
    this.entries.delete(id);
    if (this.entries.size >= preloadReuseMaxEntries) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(id, { decision, model, until: now + ttlMs });
  }
}

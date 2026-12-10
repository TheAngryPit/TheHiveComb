import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { evaluateTypeSafe, originOf, readKey, type HintAnswer } from "./hint.js";

/**
 * Skill preload: when a Jev-only router is confident that one skill is made for the operator's message, the gateway puts that skill's
 * SKILL.md in the prompt hook's output, so the agent has it before its turn starts. Anything less than confident is not a preload and
 * the hint behaves as it would without this file. The router is variant v4 of bench/jev-router (one Choice over every skill in both
 * option orders, averaged, each description split in code into does / use_when / not_for, plus one any-fits Noul), and its thresholds
 * are the ones that dev calibration measured. The question wording and the thresholds live here and nowhere else.
 */

export const preloadConfigFile = "preload.json";
export const preloadLedgerFile = "preload.jsonl";
export const preloadRubric = "preload-v4";
export const preloadThresholds = { fit: 0.7, noFit: 0.3, pick: 0.7 } as const;
export const preloadBodyChars = 8_000;
const defaultModel = "jev-latest";

const pickInstructions = "Which of these skills is made for the work that `request` asks for?";
const anyInstructions = "Is any skill in `skills` made for the work that `request` asks for?";
const anyCriteria = {
  true: "`request` asks the agent to carry out a task, and one of the skills in `skills` describes the procedure for that kind of task.",
  false: "`request` asks for a fact, a definition, an explanation, an opinion or a short piece of text that needs no procedure, or for work that none of the skills in `skills` is made for.",
};

export type PreloadConfig = { provider: "typesafe"; model: string; key_file: string; base_url?: string };
export type PreloadSkill = { name: string; full: string };
export type PreloadWhy = "preload" | "no_fit" | "undecided_fit" | "undecided_pick" | "incomplete_answer" | "no_skills";
export type PreloadDecision = { skill: string | null; why: PreloadWhy; p_fit: number | null; p_pick: number; p_second: number; runner_up: string | null; raw_pick: string | null; orders_agree: boolean };
export type PreloadOutcome =
  | { status: "preload"; skill: string; text: string; p_fit: number; p_pick: number; model: string }
  | { status: "no"; why: PreloadWhy; raw_pick: string | null; p_fit: number | null; p_pick: number | null }
  | { status: "error"; reason: string };
export type PreloadRow = {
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

/** The description split the way the router reads it: what the skill does, when to use it, what it is not for. */
export function structuredDescription(text: string): { does: string; use_when?: string; not_for?: string } {
  const notFor = /\s*Not for\s+(.*)$/su.exec(text);
  const head = notFor ? text.slice(0, notFor.index) : text;
  const useWhen = /\s*Use when\s+(.*)$/su.exec(head);
  const does = useWhen ? head.slice(0, useWhen.index) : head;
  return {
    does: does.trim(),
    ...(useWhen?.[1] === undefined ? {} : { use_when: useWhen[1].trim() }),
    ...(notFor?.[1] === undefined ? {} : { not_for: notFor[1].trim() }),
  };
}

export function buildPreloadRequest(message: string, skills: PreloadSkill[]) {
  const options = (list: PreloadSkill[]) => Object.fromEntries(list.map((skill) => [skill.name, structuredDescription(skill.full)]));
  return {
    state: { request: message, skills: options(skills) },
    questions: {
      pick_a: { type: "choice", instructions: pickInstructions, criteria: options(skills) },
      pick_b: { type: "choice", instructions: pickInstructions, criteria: options([...skills].reverse()) },
      any_fits: { type: "noul", instructions: anyInstructions, criteria: anyCriteria },
    },
  };
}

const probabilitiesOf = (answer: unknown): Record<string, number> => {
  if (!isRecord(answer) || !isRecord(answer.probabilities)) return {};
  return Object.fromEntries(Object.entries(answer.probabilities).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
};

const choiceOf = (answer: unknown): string | null => (isRecord(answer) && typeof answer.choice === "string" ? answer.choice : null);

/** The measured rule: preload when the any-fits Noul says yes (p_fit at least 0.7) and the averaged pick is at least 0.7 sure. */
export function decidePreload(answers: Record<string, unknown>): PreloadDecision {
  const a = probabilitiesOf(answers.pick_a);
  const b = probabilitiesOf(answers.pick_b);
  const averaged = [...new Set([...Object.keys(a), ...Object.keys(b)])].map((name): [string, number] => [name, ((a[name] ?? 0) + (b[name] ?? 0)) / 2]).sort((x, y) => y[1] - x[1]);
  const [top, second] = averaged;
  const fit = isRecord(answers.any_fits) && typeof answers.any_fits.probabilityTrue === "number" ? answers.any_fits.probabilityTrue : null;
  const base = {
    p_fit: fit === null ? null : round(fit), p_pick: round(top?.[1] ?? 0), p_second: round(second?.[1] ?? 0), runner_up: second?.[0] ?? null,
    raw_pick: top?.[0] ?? null, orders_agree: choiceOf(answers.pick_a) === choiceOf(answers.pick_b),
  };
  if (top === undefined) return { ...base, skill: null, why: "incomplete_answer" };
  if (fit === null) return { ...base, skill: null, why: "incomplete_answer" };
  if (fit < preloadThresholds.noFit) return { ...base, skill: null, why: "no_fit" };
  if (fit < preloadThresholds.fit) return { ...base, skill: null, why: "undecided_fit" };
  if (top[1] < preloadThresholds.pick) return { ...base, skill: null, why: "undecided_pick" };
  return { ...base, skill: top[0], why: "preload" };
}

/** What the hook carries for a preload: one header line naming the skill and the two probabilities, then the skill's SKILL.md cut at `cap` characters. */
export function preloadText(skill: string, body: string, probabilities: { p_fit: number; p_pick: number }, cap = preloadBodyChars): string {
  const header = `Preloaded skill: ${skill} (p_fit ${probabilities.p_fit}, p_pick ${probabilities.p_pick}). Its SKILL.md follows: use it as if you had loaded it from the skill vault, with no search or load needed.`;
  const text = body.length > cap ? `${body.slice(0, cap)}\n\n[Preload cut at ${cap} of ${body.length} characters: load the skill from the vault for the rest.]` : body;
  return `${header}\n\n${text}`;
}

const invalid = () => new Error("preload_config_invalid");

/** The preload's model and key file, or null when preload is off (no file). A file that is there but wrong is an error, not "off". */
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
  if (!isRecord(row) || (row.provider ?? "typesafe") !== "typesafe" || typeof row.key_file !== "string" || !path.isAbsolute(row.key_file)) throw invalid();
  const model = typeof row.model === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(row.model) ? row.model : defaultModel;
  const base = row.base_url === undefined ? undefined : originOf(row.base_url);
  if (base === null) throw invalid();
  return { provider: "typesafe", model, key_file: row.key_file, ...(base === undefined ? {} : { base_url: base }) };
}

export async function writePreloadConfig(gatewayDir: string, config: { model?: string; keyFile: string; baseUrl?: string }): Promise<PreloadConfig> {
  const base = config.baseUrl === undefined ? undefined : originOf(config.baseUrl);
  if (base === null) throw new Error("preload_base_url_invalid");
  const next: PreloadConfig = { provider: "typesafe", model: config.model ?? defaultModel, key_file: path.resolve(config.keyFile), ...(base === undefined ? {} : { base_url: base }) };
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(next.model)) throw new Error("preload_model_invalid");
  await readKey(next.key_file);
  const file = path.join(gatewayDir, preloadConfigFile);
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await fs.rename(temporary, file);
  return next;
}

const failure = (error: unknown) => (error instanceof Error && /^hint_[a-z_]+$/.test(error.message) ? error.message : "preload_failed");

/** One Jev call over every skill the caller may see. Never throws: a failure is an `error` outcome, which is not a `no`. */
export async function answerPreload(message: string, skills: PreloadSkill[], bodyOf: (name: string) => string | null, config: PreloadConfig,
  options: { signal: AbortSignal; fetchImpl?: typeof fetch }): Promise<PreloadOutcome> {
  if (skills.length === 0) return { status: "no", why: "no_skills", raw_pick: null, p_fit: null, p_pick: null };
  let key: string;
  try { key = await readKey(config.key_file); } catch (error) { return { status: "error", reason: failure(error) }; }
  const asked = await evaluateTypeSafe(buildPreloadRequest(message, skills), { key, model: config.model, signal: options.signal, fetchImpl: options.fetchImpl, baseUrl: config.base_url });
  if (asked.status !== "ok") return { status: "error", reason: asked.reason };
  const decision = decidePreload(asked.result.answers);
  if (decision.skill === null || decision.p_fit === null) return { status: "no", why: decision.why, raw_pick: decision.raw_pick, p_fit: decision.p_fit, p_pick: decision.p_pick };
  const body = bodyOf(decision.skill);
  if (body === null) return { status: "error", reason: "skill_unreadable" };
  return { status: "preload", skill: decision.skill, text: preloadText(decision.skill, body, { p_fit: decision.p_fit, p_pick: decision.p_pick }), p_fit: decision.p_fit, p_pick: decision.p_pick, model: asked.result.model };
}

export function preloadRow(outcome: PreloadOutcome, meta: { harness: string; message: string; ms: number }): PreloadRow {
  const base = { at: new Date().toISOString(), harness: meta.harness, prompt_sha256: createHash("sha256").update(meta.message).digest("hex"), ms: meta.ms };
  if (outcome.status === "preload") return { ...base, decision: "preload", skill: outcome.skill, p_fit: outcome.p_fit, p_pick: outcome.p_pick, why: "preload", reason: null };
  if (outcome.status === "no") return { ...base, decision: "no", skill: null, p_fit: outcome.p_fit, p_pick: outcome.p_pick, why: outcome.why, reason: null };
  return { ...base, decision: "error", skill: null, p_fit: null, p_pick: null, why: null, reason: outcome.reason };
}

/** The preload for one hint, recorded in the gateway's own ledger; null when preload is not configured. Never throws. */
export async function runPreload(input: { gatewayDir: string; message: string; skills: PreloadSkill[]; bodyOf: (name: string) => string | null; harness: string; signal: AbortSignal; fetchImpl?: typeof fetch }): Promise<PreloadOutcome | null> {
  const started = Date.now();
  const config = await readPreloadConfig(input.gatewayDir).catch((error: unknown) => (error instanceof Error ? error : new Error("preload_config_unreadable")));
  if (config === null) return null;
  const outcome: PreloadOutcome = config instanceof Error
    ? { status: "error", reason: config.message }
    : await answerPreload(input.message, input.skills, input.bodyOf, config, { signal: input.signal, fetchImpl: input.fetchImpl });
  const row = preloadRow(outcome, { harness: input.harness, message: input.message, ms: Date.now() - started });
  await fs.appendFile(path.join(input.gatewayDir, preloadLedgerFile), `${JSON.stringify(row)}\n`, { mode: 0o600 }).catch(() => undefined);
  return outcome;
}

/** The hint answer a preload makes: the same shape as any other hint, so the hooks print it unchanged. */
export function preloadAnswer(outcome: Extract<PreloadOutcome, { status: "preload" }>): HintAnswer {
  return {
    status: "ok", action: "hint", skill: outcome.skill, why: "preload", text: outcome.text, model: outcome.model, rubric_version: preloadRubric, calls: 1,
    signals: { gates: { p_fit: outcome.p_fit, p_pick: outcome.p_pick }, candidates: [] },
  };
}

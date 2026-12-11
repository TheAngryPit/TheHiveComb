import { chooseSkill } from "../../integrations/openclaw/hint.js";
import { bm25Search } from "./lib.mjs";

export const thresholds = { yes: 0.7, no: 0.3, pick: 0.7 };

const fullOf = (skill) => skill.full ?? skill.description;

export function structured(skill) {
  const text = fullOf(skill);
  const notFor = /\s*Not for\s+(.*)$/su.exec(text);
  const head = notFor ? text.slice(0, notFor.index) : text;
  const useWhen = /\s*Use when\s+(.*)$/su.exec(head);
  const does = useWhen ? head.slice(0, useWhen.index) : head;
  return {
    does: does.trim(),
    ...(useWhen ? { use_when: useWhen[1].trim() } : {}),
    ...(notFor ? { not_for: notFor[1].trim() } : {}),
  };
}

const optionsOf = (skills, style) => Object.fromEntries(skills.map((s) => [s.name, style === "structured" ? structured(s) : fullOf(s)]));

const PICK = "Which of these skills is made for the work that `request` asks for?";
const ANY = "Is any skill in `skills` made for the work that `request` asks for?";
const ANY_CRITERIA = {
  true: "`request` asks the agent to carry out a task, and one of the skills in `skills` describes the procedure for that kind of task.",
  false: "`request` asks for a fact, a definition, an explanation, an opinion or a short piece of text that needs no procedure, or for work that none of the skills in `skills` is made for.",
};
const fitQuestion = (skill, style) => ({
  type: "noul",
  instructions: `Does the skill \`${skill.name}\` do the specific thing that \`request\` asks for? It is described as: ${style === "structured" ? JSON.stringify(structured(skill)) : fullOf(skill)}`,
});

export function buildRequest(task, candidates, config) {
  const style = config.style ?? "plain";
  const questions = {
    pick_a: { type: "choice", instructions: PICK, criteria: optionsOf(candidates, style) },
    pick_b: { type: "choice", instructions: PICK, criteria: optionsOf([...candidates].reverse(), style) },
    any_fits: { type: "noul", instructions: ANY, criteria: ANY_CRITERIA },
  };
  if (config.fits) candidates.forEach((skill, i) => { questions[`fits_${i}`] = fitQuestion(skill, style); });
  const state = { request: task.prompt, skills: Object.fromEntries(candidates.map((s) => [s.name, style === "structured" ? structured(s) : fullOf(s)])) };
  return { state, questions };
}

const average = (a, b) => {
  const merged = {};
  for (const key of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) merged[key] = ((a?.[key] ?? 0) + (b?.[key] ?? 0)) / 2;
  return merged;
};
const top = (dist) => Object.entries(dist).sort((x, y) => y[1] - x[1]);

export function decideFrom(answers, candidates, config) {
  const dist = average(answers.pick_a?.probabilities, answers.pick_b?.probabilities);
  const ranked = top(dist);
  const [pickName, pPick] = ranked[0] ?? [null, 0];
  const second = ranked[1]?.[1] ?? 0;
  const pFit = answers.any_fits?.probabilityTrue ?? null;
  const index = candidates.findIndex((s) => s.name === pickName);
  const fitsPick = config.fits && index >= 0 ? (answers[`fits_${index}`]?.probabilityTrue ?? null) : null;
  const signals = {
    raw_pick: pickName,
    p_pick: round(pPick),
    p_second: round(second),
    runner_up: ranked[1]?.[0] ?? null,
    orders_agree: answers.pick_a?.choice === answers.pick_b?.choice,
    p_fit: pFit === null ? null : round(pFit),
    ...(config.fits ? { fits_pick: fitsPick === null ? null : round(fitsPick), fits_max: round(Math.max(...candidates.map((_, i) => answers[`fits_${i}`]?.probabilityTrue ?? 0))) } : {}),
  };
  if (pFit === null) return { chosen: null, why: "incomplete_answer", signals };
  if (pFit < thresholds.no) return { chosen: null, why: "no_fit", signals };
  if (pFit < thresholds.yes) return { chosen: null, why: "undecided_fit", signals };
  if (pPick < thresholds.pick) return { chosen: null, why: "undecided_pick", signals };
  if (config.fits && (fitsPick ?? 0) < thresholds.yes) return { chosen: null, why: "pick_does_not_fit", signals };
  return { chosen: pickName, why: "preload", signals };
}

const round = (x) => Math.round(x * 1000) / 1000;

export const variantConfigs = {
  v1: { retrieve: "bm25:10", style: "plain", fits: false, summary: "BM25 top-10, Choice in two orders plus any-fits Noul" },
  v2: { retrieve: "all", style: "plain", fits: false, summary: "all 80 skills as options, Choice in two orders plus any-fits Noul" },
  v3: { retrieve: "all", style: "plain", fits: true, summary: "v2 plus one fits Noul per skill, in the same request" },
  v4: { retrieve: "all", style: "structured", fits: false, summary: "v2 with each description split in code into does, use_when, not_for" },
  v5: { retrieve: "all", style: "structured", fits: true, summary: "v4 plus one fits Noul per skill" },
};

export async function runVariant(id, { task, skills, index, jev }) {
  const config = variantConfigs[id];
  const candidates = config.retrieve === "all"
    ? skills
    : bm25Search(index, task.prompt, Number(config.retrieve.split(":")[1])).map((c) => c.skill);
  const request = buildRequest(task, candidates, config);
  const outcome = await jev.evaluate(request);
  if (outcome.status !== "ok") return { error: outcome.reason };
  const decided = decideFrom(outcome.result.answers, candidates, config);
  return { ...decided, retrieved: candidates.length < skills.length ? candidates.map((c) => c.name) : undefined, model: outcome.result.model };
}

export async function runBaseline({ task, skills, jev }) {
  const result = await chooseSkill({ message: task.prompt, previous: "", skills, evaluate: jev.evaluate });
  if (result.error) return { error: result.error };
  const { decision } = result;
  return {
    chosen: decision.action === "hint" ? decision.skill : null,
    why: `${decision.action}:${decision.why}`,
    action: decision.action,
    rival: decision.rival ?? null,
    leads: decision.leads ?? null,
    signals: result.signals,
    model: result.model,
  };
}

import { readFileSync, appendFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OwnerVault, words } from "../../dist/src/vault/skills.js";
import { evaluateTypeSafe } from "../../dist/src/gateway/hint.js";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, "../..");
export const keyFile = process.env.TYPESAFE_KEY_FILE ?? "/Users/vitorcepedalopes/.theangryskills/typesafe.key";
export const budgetCap = Number(process.env.JEV_BUDGET_CAP ?? 2900);
export const ledgerFile = path.join(here, "runs", "ledger.jsonl");

export function loadSuite(split, suite = "v2") {
  const dir = path.join(repo, "bench", "suite", suite);
  const tasks = readFileSync(path.join(dir, "tasks.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { dir, tasks: split === "all" ? tasks : tasks.filter((t) => t.split === split) };
}

export async function loadLibrary(suiteDir) {
  const vault = new OwnerVault(path.join(suiteDir, "skills"));
  await vault.refresh(true);
  return { vault, skills: vault.hintLibrary() };
}

export function callsSoFar() {
  if (!existsSync(ledgerFile)) return 0;
  return readFileSync(ledgerFile, "utf8").split("\n").filter(Boolean).reduce((n, line) => n + JSON.parse(line).calls, 0);
}

export function recordRun(entry) {
  mkdirSync(path.dirname(ledgerFile), { recursive: true });
  appendFileSync(ledgerFile, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

function readKey() {
  const stat = statSync(keyFile);
  if ((stat.mode & 0o077) !== 0) throw new Error("key file is not private");
  return readFileSync(keyFile, "utf8").trim();
}

export function makeJev({ model = "jev-latest", maxAttempts = 3, dry = false } = {}) {
  const state = { calls: 0, questions: 0, models: new Set(), log: [] };
  const startedWith = callsSoFar();
  async function evaluate(input) {
    state.log.push({ state: input.state, questions: input.questions });
    if (dry) return { status: "unavailable", reason: "dry_run" };
    let outcome = { status: "unavailable", reason: "not_called" };
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (startedWith + state.calls + 1 > budgetCap) throw new Error(`budget cap ${budgetCap} reached`);
      state.calls += 1;
      state.questions += Object.keys(input.questions).length;
      outcome = await evaluateTypeSafe(input, { key: readKey(), model, signal: AbortSignal.timeout(30_000) });
      if (outcome.status === "ok") {
        state.models.add(outcome.result.model);
        return outcome;
      }
      if (!/^(timed_out|unreachable|http_(429|5\d\d))$/.test(outcome.reason)) return outcome;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
    return outcome;
  }
  return { evaluate, state };
}

const stem = (word) => (word.length > 4 ? word.replace(/(ing|ed|es|s)$/u, "") : word);
export const terms = (text) => words(text).map(stem);

export function bm25Index(skills) {
  const docs = skills.map((skill) => {
    const body = [skill.name, skill.name, skill.name, skill.full ?? skill.description, skill.excerpt ?? ""].join(" ");
    const list = terms(body);
    const tf = new Map();
    for (const term of list) tf.set(term, (tf.get(term) ?? 0) + 1);
    return { skill, tf, length: list.length };
  });
  const df = new Map();
  for (const doc of docs) for (const term of doc.tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
  const average = docs.reduce((n, d) => n + d.length, 0) / docs.length;
  return { docs, df, average, size: docs.length };
}

export function bm25Search(index, query, k) {
  const queryTerms = [...new Set(terms(query))];
  const k1 = 1.2;
  const b = 0.75;
  const scored = index.docs.map((doc) => {
    let score = 0;
    for (const term of queryTerms) {
      const f = doc.tf.get(term);
      if (!f) continue;
      const idf = Math.log(1 + (index.size - (index.df.get(term) ?? 0) + 0.5) / ((index.df.get(term) ?? 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * doc.length) / index.average)));
    }
    return { skill: doc.skill, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b2) => b2.score - a.score || a.skill.name.localeCompare(b2.skill.name)).slice(0, k);
}

export function percentile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(q * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank))];
}

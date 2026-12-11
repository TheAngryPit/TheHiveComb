import { readFileSync } from "node:fs";
import { percentile } from "./lib.mjs";

export function summarize(rows) {
  const targets = rows.filter((r) => r.kind === "target");
  const nulls = rows.filter((r) => r.kind === "null");
  const right = targets.filter((r) => r.chosen === r.target);
  const wrong = targets.filter((r) => r.chosen && r.chosen !== r.target);
  const missed = targets.filter((r) => !r.chosen);
  const nullOk = nulls.filter((r) => !r.chosen);
  const preloaded = rows.filter((r) => r.chosen);
  const ms = rows.map((r) => r.ms);
  const errors = rows.filter((r) => r.error);
  return {
    router: rows[0]?.router, split: rows[0]?.split, tasks: rows.length,
    targets: targets.length, right: right.length, right_rate: rate(right.length, targets.length),
    wrong_picks_on_targets: wrong.length, no_pick_on_targets: missed.length,
    nulls: nulls.length, null_correct: nullOk.length, null_correct_rate: rate(nullOk.length, nulls.length),
    preloads: preloaded.length, preload_precision: rate(preloaded.filter((r) => r.correct).length, preloaded.length),
    wrong_total: wrong.length + nulls.length - nullOk.length,
    ms_p50: percentile(ms, 0.5), ms_p95: percentile(ms, 0.95),
    jev_calls: rows.reduce((n, r) => n + r.jev_calls, 0),
    jev_calls_per_decision: round(rows.reduce((n, r) => n + r.jev_calls, 0) / rows.length),
    errors: errors.length,
  };
}

const rate = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : null);
const round = (x) => Math.round(x * 100) / 100;

export const readRows = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

if (import.meta.main) {
  for (const file of process.argv.slice(2)) {
    const rows = readRows(file);
    console.log(file);
    console.log(JSON.stringify(summarize(rows)));
    const bad = rows.filter((r) => !r.correct);
    for (const r of bad) console.log(`  ${r.id} ${r.kind} target=${r.target ?? "-"} chosen=${r.chosen ?? "null"} ${r.raw_pick ? `raw=${r.raw_pick}` : ""} why=${r.why ?? r.error} ${r.signals ? JSON.stringify(r.signals).slice(0, 200) : ""}`);
  }
}

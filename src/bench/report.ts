import { promises as fs } from "node:fs";
import path from "node:path";
import { skillrouterInstruction } from "./arms.js";
import { minPlausibleTurnMs } from "./outcome.js";
import { median, formatRate, percent, rate, separated, type Rate } from "./stats.js";
import { readManifest, readPreloadDecisions, readRecords, trialKey } from "./records.js";
import { readTasks } from "./suite.js";
import { type ArmId, type ArmStatus, type MissCause, type RunManifest, type Task, type TrialRecord } from "./types.js";

export type ArmReport = {
  id: ArmId;
  status: "run" | "not_run";
  reason?: string;
  trials: number;
  infrastructure_errors: number;
  outcome_endings: number;
  right_skill_loaded: Rate;
  clean_miss: Rate;
  wrong_load: Rate;
  miss_causes: Record<MissCause, number>;
  agreement: { agreeing: number; tasks: number } | null;
  median_duration_ms: number | null;
  median_tool_calls: number | null;
  median_tokens: number | null;
  tokens_reported: number;
  hook_fired: { fired: number; trials: number } | null;
  preload: { preloaded: Rate; wrong_preload: number; decisions: PreloadDecisions | null } | null;
};

export type PreloadDecisions = { preload: number; no: number; error: number };

export type Report = {
  schema: "thehivecomb.bench.report.v1";
  suite: string;
  host: string;
  host_version: string;
  models: string[];
  date: string;
  command: string;
  finished: boolean;
  counted_split: "test";
  trials_per_task: number;
  min_turn_ms: number;
  arms: ArmReport[];
  differences: string[];
  differences_withheld: string[];
  notes: string[];
  does_not_measure: string[];
};

const lastWins = (records: TrialRecord[]): TrialRecord[] => {
  const byKey = new Map<string, TrialRecord>();
  for (const record of records) byKey.set(trialKey(record.arm, record.task, record.trial), record);
  return [...byKey.values()];
};

const countCauses = (records: TrialRecord[]): Record<MissCause, number> => {
  const count = (cause: MissCause) => records.filter((record) => record.miss_cause === cause).length;
  return { no_search: count("no_search"), not_surfaced: count("not_surfaced"), surfaced_not_loaded: count("surfaced_not_loaded"), wrong_load: count("wrong_load") };
};

const given = (record: TrialRecord): string[] => (record.preload ? [...record.loaded, record.preload.skill] : record.loaded);

const agreementOf = (clean: TrialRecord[], targets: Map<string, Task>, trials: number): { agreeing: number; tasks: number } | null => {
  if (trials < 2) return null;
  const byTask = new Map<string, boolean[]>();
  for (const record of clean) {
    const target = targets.get(record.task)?.target ?? null;
    const hit = target === null ? given(record).length === 0 : given(record).includes(target);
    byTask.set(record.task, [...(byTask.get(record.task) ?? []), hit]);
  }
  const repeated = [...byTask.values()].filter((hits) => hits.length >= 2);
  return repeated.length === 0 ? null : { agreeing: repeated.filter((hits) => hits.every((hit) => hit === hits[0])).length, tasks: repeated.length };
};

const countDecisions = (decisions: Array<"preload" | "no" | "error">): PreloadDecisions => ({
  preload: decisions.filter((decision) => decision === "preload").length, no: decisions.filter((decision) => decision === "no").length, error: decisions.filter((decision) => decision === "error").length,
});

function armReport(status: ArmStatus, records: TrialRecord[], targets: Map<string, Task>, trials: number, decisions: Array<"preload" | "no" | "error">): ArmReport {
  const mine = records.filter((record) => record.arm === status.id && targets.get(record.task)?.split === "test");
  const clean = mine.filter((record) => record.error_class !== "infrastructure");
  const tokenValues = clean.flatMap((record) => (record.tokens === null ? [] : [record.tokens]));
  const withTarget = clean.filter((record) => targets.get(record.task)?.target != null);
  const noTarget = clean.filter((record) => targets.get(record.task)?.target === null);
  const right = withTarget.filter((record) => given(record).includes(targets.get(record.task)?.target ?? ""));
  const wrong = withTarget.filter((record) => record.loaded.some((name) => name !== targets.get(record.task)?.target));
  const missed = noTarget.filter((record) => given(record).length === 0);
  const hookKnown = clean.filter((record) => record.hook_fired !== null);
  const preloads = records.some((record) => record.arm === status.id && record.preload !== undefined) || decisions.length > 0;
  return {
    preload: preloads
      ? { preloaded: rate(clean.filter((record) => record.preload).length, clean.length), wrong_preload: clean.filter((record) => record.preload && record.preload.skill !== (targets.get(record.task)?.target ?? null)).length, decisions: decisions.length > 0 ? countDecisions(decisions) : null }
      : null,
    hook_fired: hookKnown.length === 0 ? null : { fired: hookKnown.filter((record) => record.hook_fired === true).length, trials: hookKnown.length },
    id: status.id, status: status.status === "not_run" && !records.some((record) => record.arm === status.id) ? "not_run" : "run", ...(status.reason ? { reason: status.reason } : {}), trials: mine.length, infrastructure_errors: mine.length - clean.length, outcome_endings: clean.filter((record) => record.error_class === "outcome").length,
    miss_causes: countCauses(withTarget), agreement: agreementOf(clean, targets, trials),
    right_skill_loaded: rate(right.length, withTarget.length), clean_miss: rate(missed.length, noTarget.length), wrong_load: rate(wrong.length, withTarget.length),
    median_duration_ms: median(clean.map((record) => record.duration_ms)), median_tool_calls: median(clean.map((record) => record.tool_calls)),
    median_tokens: median(tokenValues), tokens_reported: tokenValues.length,
  };
}

const withheld = (a: ArmId, b: ArmId) => a === "skillrouter" || b === "skillrouter";

const metrics: Array<{ key: "right_skill_loaded" | "clean_miss" | "wrong_load"; label: string; higherIsBetter: boolean }> = [
  { key: "right_skill_loaded", label: "right skill loaded", higherIsBetter: true },
  { key: "clean_miss", label: "clean miss", higherIsBetter: true },
  { key: "wrong_load", label: "wrong load", higherIsBetter: false },
];

/** Everything here is computed from the raw records and the task file in the run directory, and nothing else. */
export function buildReport(manifest: RunManifest, allRecords: TrialRecord[], tasks: Task[], decisions: Map<ArmId, Array<"preload" | "no" | "error">> = new Map()): Report {
  const records = lastWins(allRecords);
  const targets = new Map(tasks.map((task) => [task.id, task]));
  const arms = manifest.arms.map((status) => armReport(status, records, targets, manifest.trials, decisions.get(status.id) ?? []));
  const ran = arms.filter((arm) => arm.status === "run");
  const differences: string[] = [];
  const countedModels = [...new Set(ran.flatMap((arm) => records.filter((record) => record.arm === arm.id && record.error_class !== "infrastructure" && targets.get(record.task)?.split === "test").map((record) => record.model)))].sort();
  const blockers = [
    ...(countedModels.length > 1 ? [`the counted trials ran on more than one model (${countedModels.join(", ")}), whether within one arm or across arms, so they were not measured on the same model`] : []),
    ...ran.filter((arm) => arm.infrastructure_errors > 0).map((arm) => `${arm.id} has ${arm.infrastructure_errors} infrastructure error${arm.infrastructure_errors === 1 ? "" : "s"} (rerun with --retry-errors)`),
    ...(new Set(ran.map((arm) => `${arm.right_skill_loaded.n}/${arm.clean_miss.n}`)).size > 1 ? ["the arms do not have the same number of counted trials, so they were not measured on the same data"] : []),
  ];
  for (const metric of blockers.length > 0 ? [] : metrics) {
    for (const a of ran) for (const b of ran) {
      if (a.id === b.id || withheld(a.id, b.id) || !separated(a[metric.key], b[metric.key])) continue;
      const aValue = a[metric.key].p ?? 0;
      const bValue = b[metric.key].p ?? 0;
      if (metric.higherIsBetter ? aValue > bValue : aValue < bValue) differences.push(`${a.id} beats ${b.id} on ${metric.label}: ${formatRate(a[metric.key])} against ${formatRate(b[metric.key])}`);
    }
  }
  const notes: string[] = [];
  const testRecords = records.filter((record) => targets.get(record.task)?.split === "test");
  if (testRecords.length === 0) notes.push("There are no test-split trials in this run, so none of these numbers is publishable. Only the test split counts.");
  const planned = manifest.tasks.length * manifest.trials * ran.length;
  if (manifest.finished_at === null) notes.push(`The run is not finished: ${records.length} of ${planned} trials are recorded, so the numbers cover only those.`);
  if (ran.some((arm) => arm.infrastructure_errors > 0)) notes.push("Trials that ended in an infrastructure error (the host could not start, was signed out or rate limited, lost an MCP server, or ended with no result) are counted in the infrastructure column and left out of every rate.");
  if (ran.some((arm) => arm.outcome_endings > 0)) notes.push("Trials that ended on a timeout, max turns or a host error after the agent had used a tool stay in the rates with whatever they loaded, and are counted in the outcome column.");
  if (manifest.min_turn_ms !== minPlausibleTurnMs) notes.push(`The turn-time floor was lowered to ${manifest.min_turn_ms} ms from the standard ${minPlausibleTurnMs} ms, so this run is not publishable.`);
  if (blockers.length > 0) notes.push(`No difference is called: ${blockers.join("; ")}.`);
  if (ran.some((arm) => arm.id === "skillrouter")) {
    notes.push(`skillrouter ran with the vendor's own instruction line, unchanged: "${skillrouterInstruction}" That line scopes routing to design, copy, SEO, accessibility, performance and motion work, and this suite is general developer work, so the arm is not a like-for-like comparison and no difference is called between it and any other arm.`);
  }
  for (const arm of arms) if (arm.status === "not_run") notes.push(`${arm.id} did not run: ${arm.reason ?? "no reason recorded"}`);
  if (differences.length === 0 && ran.length > 1 && blockers.length === 0) notes.push("No difference between arms is called: no two intervals are fully apart on any metric.");
  const models = [...new Set(records.map((record) => record.model))].sort();
  if (models.length > 1) notes.push(`More than one model name appears in the records (${models.join(", ")}); the arms may not have used the same model.`);
  return {
    schema: "thehivecomb.bench.report.v1", suite: manifest.suite, host: manifest.host, host_version: manifest.host_version, models, date: manifest.created_at, command: manifest.command,
    does_not_measure: doesNotMeasure(manifest, arms), finished: manifest.finished_at !== null, counted_split: "test", trials_per_task: manifest.trials, min_turn_ms: manifest.min_turn_ms, arms, differences, differences_withheld: blockers, notes,
  };
}

const executorSetupCaveat = "Executor setup: Claude Code defers Executor's skills and describe tools behind tool search, while the comb arms' tools load upfront (anthropic/alwaysLoad), and the arm blocks Executor's call, execute and resume tools, which Executor's built-in skills point agents at. Executor's numbers carry both differences.";

const preloadCaveat = "comb-preload: a preload is not a tool-call load, so \"right skill loaded\" counts a trial when the target was preloaded or loaded by a tool call. The arm measures whether handing the agent the skill before its turn cuts tool calls, time and tokens without losing the right skill; it does not measure the quality of the work done with the skill. The router was built by an agent that had read the suite's answer key (SPEC Amendment 8), so its accuracy on this suite is an upper bound and says nothing about other skill libraries.";

const doesNotMeasure = (manifest: RunManifest, arms: ArmReport[]): string[] => [
  "Task success: a load is not a correct answer, and every trial is a planning-only turn, so nothing here says the work would have been done well.",
  "Token cost: no price or spend is measured. Tokens are shown only as the host's own total tokens incl. cache (input, output, cache writes and cache reads), when its stream reports one.",
  `Hosts other than ${manifest.host} ${manifest.host_version}: one host and one model were run, and the numbers do not carry over to another host or model.`,
  ...(arms.some((arm) => arm.id === "executor" && arm.status === "run") ? [executorSetupCaveat] : []),
  ...(arms.some((arm) => arm.id === "comb-preload" && arm.status === "run") ? [preloadCaveat] : []),
  ...arms.filter((arm) => arm.status === "not_run").map((arm) => `${arm.id} did not run: ${arm.reason ?? "no reason recorded"}`),
];

const tokensText = (arm: ArmReport) => (arm.median_tokens === null ? "not reported by host" : `${arm.median_tokens}${arm.tokens_reported < arm.trials ? ` (from ${arm.tokens_reported} of ${arm.trials} trials)` : ""}`);

const seconds = (ms: number | null) => (ms === null ? "n/a" : `${Math.round(ms / 100) / 10}s`);

export function reportMarkdown(report: Report): string {
  const lines = [
    `# TheHiveComb bench report: suite ${report.suite}`,
    "",
    `- Host: ${report.host} ${report.host_version}`,
    `- Model: ${report.models.length > 0 ? report.models.join(", ") : "none recorded"}`,
    `- Date: ${report.date}`,
    `- Counted: test split only. Rates are k/n (percent) with a Wilson 95% interval.`,
    `- Trials per task: ${report.trials_per_task}`,
    `- Limits: a trial that took under ${report.min_turn_ms} ms or made no host turn is an infrastructure error, never a result.`,
    `- Command: \`${report.command}\``,
    "",
    "| Arm | Right skill loaded | Clean miss | Wrong load | Median time | Median tool calls | Median tokens (total incl. cache) | Hook fired | Infrastructure errors | Outcome endings |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const arm of report.arms) {
    if (arm.status === "not_run") { lines.push(`| ${arm.id} | not_run | not_run | not_run | | | | | | |`); continue; }
    lines.push(`| ${arm.id} | ${formatRate(arm.right_skill_loaded)} | ${formatRate(arm.clean_miss)} | ${formatRate(arm.wrong_load)} | ${seconds(arm.median_duration_ms)} | ${arm.median_tool_calls ?? "n/a"} | ${tokensText(arm)} | ${arm.hook_fired === null ? "not reported by host" : `${arm.hook_fired.fired}/${arm.hook_fired.trials}`} | ${arm.infrastructure_errors} | ${arm.outcome_endings} |`);
  }
  lines.push(
    "", "## Why the target was not loaded", "",
    "Counted trials on tasks with a target where the target was not loaded, by one cause each, read from the transcript the same way for every arm. no_search: no call to the skill source at all. not_surfaced: the source was called and never showed the target. surfaced_not_loaded: the target was shown or listed and never loaded. wrong_load: another skill was loaded. Native arms list every skill in the agent's context, so they count as surfaced.", "",
    "| Arm | no_search | not_surfaced | surfaced_not_loaded | wrong_load |", "| --- | --- | --- | --- | --- |",
  );
  for (const arm of report.arms) if (arm.status === "run") lines.push(`| ${arm.id} | ${arm.miss_causes.no_search} | ${arm.miss_causes.not_surfaced} | ${arm.miss_causes.surfaced_not_loaded} | ${arm.miss_causes.wrong_load} |`);
  const preloading = report.arms.filter((arm) => arm.status === "run" && arm.preload !== null);
  if (preloading.length > 0) {
    lines.push(
      "", "## Preloads", "",
      "A preload is a skill the hook handed the agent before its turn (SPEC Amendment 8). It counts as the right skill when it is the target. A wrong preload is a preload of another skill, or of any skill on a task with no target. Gateway decisions count every hint the arm's gateway answered in counted trials, a trial redone after an infrastructure error included: error is a TypeSafe or key failure that fell back to comb-hook's output, and is not a no.", "",
      "| Arm | Preloaded | Wrong preload | Gateway decisions (preload / no / error) |", "| --- | --- | --- | --- |",
    );
    for (const arm of preloading) if (arm.preload) lines.push(`| ${arm.id} | ${formatRate(arm.preload.preloaded)} | ${arm.preload.wrong_preload} | ${arm.preload.decisions === null ? "not recorded" : `${arm.preload.decisions.preload} / ${arm.preload.decisions.no} / ${arm.preload.decisions.error}`} |`);
  }
  lines.push("", "## Run-to-run agreement", "");
  if (report.trials_per_task < 2) lines.push("- one trial per task, so run-to-run noise is not measured: a rate from one trial per task cannot show how much a rerun would move it.");
  for (const arm of report.arms) {
    if (arm.status !== "run" || report.trials_per_task < 2) continue;
    lines.push(arm.agreement === null ? `- ${arm.id}: no task has two counted trials` : `- ${arm.id}: every trial agrees on ${arm.agreement.agreeing} of ${arm.agreement.tasks} tasks (${percent(arm.agreement.agreeing / arm.agreement.tasks)}); a trial agrees when it either loads the target or, on a no-target task, loads nothing`);
  }
  lines.push("", "## Differences called", "", ...(report.differences_withheld.length > 0 ? report.differences_withheld.map((line) => `- withheld: ${line}`) : report.differences.length > 0 ? report.differences.map((line) => `- ${line}`) : ["- none"]));
  lines.push("", "## What this does not measure", "", ...report.does_not_measure.map((line) => `- ${line}`));
  lines.push("", "## Notes", "", ...(report.notes.length > 0 ? report.notes.map((line) => `- ${line}`) : ["- none"]), "");
  return lines.join("\n");
}

/** Reads a run directory, recomputes the report from its records, and writes report.md and report.json beside them. */
export async function reportRun(runDir: string): Promise<{ report: Report; markdown: string } | string> {
  const manifest = await readManifest(runDir);
  if (!manifest) return `${runDir} is not a bench run directory (no readable run.json).`;
  const tasks = await readTasks(path.join(runDir, "tasks.jsonl")).catch(() => null);
  if (!tasks) return `${runDir} has no readable tasks.jsonl, so the targets are unknown.`;
  const decisions = new Map(await Promise.all(manifest.arms.map(async (status): Promise<[ArmId, Array<"preload" | "no" | "error">]> => [status.id, await readPreloadDecisions(runDir, status.id)])));
  const report = buildReport(manifest, await readRecords(runDir), tasks, decisions);
  const markdown = reportMarkdown(report);
  await fs.writeFile(path.join(runDir, "report.md"), markdown);
  await fs.writeFile(path.join(runDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  return { report, markdown };
}

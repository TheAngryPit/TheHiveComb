import { promises as fs } from "node:fs";
import path from "node:path";
import { isArmId, isErrorClass, isMissCause, isHostId, isRecord, isSplit, isStringArray, type ArmStatus, type RunManifest, type TrialRecord } from "./types.js";

export const recordsFile = (runDir: string) => path.join(runDir, "records.jsonl");
export const manifestFile = (runDir: string) => path.join(runDir, "run.json");
export const transcriptFile = (runDir: string, arm: string, task: string, trial: number) => path.join(runDir, "transcripts", arm, `${task}.${trial}.jsonl`);
export const trialKey = (arm: string, task: string, trial: number) => `${arm}|${task}|${trial}`;

export function isTrialRecord(value: unknown): value is TrialRecord {
  return isRecord(value) && typeof value.suite === "string" && typeof value.task === "string" && isSplit(value.split) && isHostId(value.host)
    && typeof value.host_version === "string" && typeof value.model === "string" && isArmId(value.arm) && typeof value.trial === "number"
    && isStringArray(value.loaded) && (value.first_load === null || typeof value.first_load === "string") && typeof value.answer_chars === "number"
    && typeof value.duration_ms === "number" && typeof value.tool_calls === "number" && (value.exit === null || typeof value.exit === "number")
    && (value.error === null || typeof value.error === "string") && (value.error_class === null || isErrorClass(value.error_class))
    && (value.error === null) === (value.error_class === null) && (value.miss_cause === null || isMissCause(value.miss_cause)) && (value.tokens === null || typeof value.tokens === "number")
    && (value.hook_fired === null || typeof value.hook_fired === "boolean")
    && (value.preload === undefined || value.preload === null || (isRecord(value.preload) && typeof value.preload.skill === "string" && typeof value.preload.p_fit === "number" && typeof value.preload.p_pick === "number"));
}

export const preloadLedgerCopy = (runDir: string, arm: string) => path.join(runDir, "preload", `${arm}.jsonl`);

/** The preload decisions the gateway of an arm wrote during a run, one per hint of a counted trial; empty when the arm has none. */
export async function readPreloadDecisions(runDir: string, arm: string): Promise<Array<"preload" | "no" | "error">> {
  const text = await fs.readFile(preloadLedgerCopy(runDir, arm), "utf8").catch(() => "");
  return text.split("\n").flatMap((line) => {
    try {
      const row: unknown = JSON.parse(line);
      return isRecord(row) && (row.decision === "preload" || row.decision === "no" || row.decision === "error") ? [row.decision] : [];
    } catch { return []; }
  });
}

export async function readRecords(runDir: string): Promise<TrialRecord[]> {
  const text = await fs.readFile(recordsFile(runDir), "utf8").catch(() => "");
  const records: TrialRecord[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let row: unknown;
    try { row = JSON.parse(line); } catch { continue; }
    const current = isRecord(row) && !("hook_fired" in row) ? { ...row, hook_fired: null } : row;
    if (isTrialRecord(current)) records.push(current);
  }
  return records;
}

export const appendRecord = (runDir: string, record: TrialRecord) => fs.appendFile(recordsFile(runDir), `${JSON.stringify(record)}\n`);

const isArmStatus = (value: unknown): value is ArmStatus =>
  isRecord(value) && isArmId(value.id) && (value.status === "run" || value.status === "not_run") && (value.reason === undefined || typeof value.reason === "string");

export function isManifest(value: unknown): value is RunManifest {
  return isRecord(value) && value.schema === "thehivecomb.bench.run.v1" && typeof value.suite === "string" && isHostId(value.host) && typeof value.host_version === "string"
    && (value.model === null || typeof value.model === "string") && Array.isArray(value.arms) && value.arms.every(isArmStatus) && Array.isArray(value.requested_arms)
    && value.requested_arms.every(isArmId) && typeof value.min_turn_ms === "number" && typeof value.trials === "number" && (value.concurrency === undefined || typeof value.concurrency === "number") && (value.split === "all" || isSplit(value.split)) && isStringArray(value.tasks)
    && typeof value.command === "string" && typeof value.created_at === "string" && (value.finished_at === null || typeof value.finished_at === "string");
}

export async function readManifest(runDir: string): Promise<RunManifest | null> {
  const text = await fs.readFile(manifestFile(runDir), "utf8").catch(() => null);
  if (text === null) return null;
  try { const row: unknown = JSON.parse(text); return isManifest(row) ? row : null; } catch { return null; }
}

export const writeManifest = (runDir: string, manifest: RunManifest) => fs.writeFile(manifestFile(runDir), `${JSON.stringify(manifest, null, 2)}\n`);

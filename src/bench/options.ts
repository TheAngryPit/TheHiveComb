import path from "node:path";
import { minPlausibleTurnMs } from "./outcome.js";
import { shippedSuiteDir } from "./suite.js";
import { armIds, hostIds, isArmId, isHostId, type ArmId, type HostId, type Split } from "./types.js";

export type BenchOptions = {
  host: HostId | null;
  arms: ArmId[];
  trials: number;
  concurrency: number;
  split: Split | "all";
  tasks: string[] | null;
  model: string | null;
  out: string | null;
  suite: string | null;
  dryRun: boolean;
  json: boolean;
  maxTrials: number | null;
  timeoutSeconds: number;
  minTurnMs: number;
  retryErrors: boolean;
  skipAuthCheck: boolean;
  bins: { claude?: string; codex?: string; executor?: string; skillrouter?: string };
  codexAuthFile: string | null;
  executorApp: string;
  executorHome: string | null;
  typesafeKeyFile: string | null;
  typesafeBaseUrl: string | null;
  reportPath: string | null;
  positional: string[];
};

const valueFlags = [
  "--host", "--arms", "--trials", "--concurrency", "--split", "--tasks", "--model", "--out", "--suite", "--max-trials", "--timeout-s", "--min-turn-ms", "--claude-bin", "--codex-bin",
  "--executor-bin", "--executor-app", "--executor-home", "--skillrouter-bin", "--codex-auth-file", "--typesafe-key-file", "--typesafe-base-url", "--report",
];
export const defaultExecutorApp = "theangryskills-vault";
const maxConcurrency = 16;
const booleanFlags = ["--dry-run", "--json", "--retry-errors", "--skip-auth-check"];

const positiveInteger = (flag: string, value: string): number | string => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : `${flag} needs a whole number of 1 or more`;
};

const suiteChoice = (value: string | undefined): string | null => {
  if (value === undefined) return null;
  return /^v\d+$/.test(value) ? shippedSuiteDir(value) : path.resolve(value);
};

/** Reads the flags shared by every bench subcommand; a string result is the message to show. */
export function parseBenchArgs(argv: string[]): BenchOptions | string {
  const values = new Map<string, string>();
  const booleans = new Set<string>();
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (booleanFlags.includes(arg)) { booleans.add(arg); continue; }
    if (!arg.startsWith("--")) { positional.push(arg); continue; }
    if (!valueFlags.includes(arg)) return `Unknown bench option: ${arg}`;
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) return `${arg} needs a value`;
    values.set(arg, value);
    index += 1;
  }
  const host = values.get("--host") ?? null;
  if (host !== null && !isHostId(host)) return `--host takes ${hostIds.join(" or ")}`;
  const armText = values.get("--arms") ?? "all";
  const names = armText === "all" ? [...armIds] : armText.split(",").map((name) => name.trim()).filter(Boolean);
  const arms = names.filter(isArmId);
  if (arms.length !== names.length || arms.length === 0) return `--arms takes all or a comma-separated list of ${armIds.join(", ")}`;
  const trials = positiveInteger("--trials", values.get("--trials") ?? "3");
  if (typeof trials === "string") return trials;
  const concurrency = Number(values.get("--concurrency") ?? "1");
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > maxConcurrency) return `--concurrency needs a whole number from 1 to ${maxConcurrency}`;
  const split = values.get("--split") ?? "test";
  if (split !== "test" && split !== "dev" && split !== "all") return "--split takes test, dev or all";
  const maxTrials = values.has("--max-trials") ? positiveInteger("--max-trials", values.get("--max-trials")!) : null;
  if (typeof maxTrials === "string") return maxTrials;
  const timeout = positiveInteger("--timeout-s", values.get("--timeout-s") ?? "240");
  if (typeof timeout === "string") return timeout;
  const floorText = values.get("--min-turn-ms");
  const minTurnMs = floorText === undefined ? minPlausibleTurnMs : Number(floorText);
  if (!Number.isInteger(minTurnMs) || minTurnMs < 0) return "--min-turn-ms needs a whole number of 0 or more";
  const executorApp = values.get("--executor-app") ?? defaultExecutorApp;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(executorApp)) return "--executor-app takes a lowercase app slug: letters, digits and dashes";
  const absolute = (flag: string) => (values.has(flag) ? path.resolve(values.get(flag)!) : undefined);
  const bins = { claude: absolute("--claude-bin"), codex: absolute("--codex-bin"), executor: absolute("--executor-bin"), skillrouter: absolute("--skillrouter-bin") };
  return {
    host, arms: [...new Set(arms)], trials, concurrency, split, tasks: values.has("--tasks") ? values.get("--tasks")!.split(",").map((id) => id.trim()).filter(Boolean) : null,
    model: values.get("--model") ?? null, out: absolute("--out") ?? null, suite: suiteChoice(values.get("--suite")), dryRun: booleans.has("--dry-run"), json: booleans.has("--json"),
    maxTrials, timeoutSeconds: timeout, minTurnMs, retryErrors: booleans.has("--retry-errors"), skipAuthCheck: booleans.has("--skip-auth-check"),
    bins: Object.fromEntries(Object.entries(bins).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    codexAuthFile: absolute("--codex-auth-file") ?? null, executorApp, executorHome: absolute("--executor-home") ?? null,
    typesafeKeyFile: absolute("--typesafe-key-file") ?? null, typesafeBaseUrl: values.get("--typesafe-base-url") ?? null,
    reportPath: absolute("--report") ?? null, positional,
  };
}

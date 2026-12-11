export const hostIds = ["claude", "codex"] as const;
export type HostId = (typeof hostIds)[number];

export const armIds = ["native", "native-index", "comb", "comb-hook", "comb-jev", "comb-ranked", "comb-preload", "executor", "skillrouter"] as const;
export type ArmId = (typeof armIds)[number];

export type Split = "dev" | "test";

export type ErrorClass = "infrastructure" | "outcome";

export const missCauses = ["no_search", "not_surfaced", "surfaced_not_loaded", "wrong_load"] as const;
export type MissCause = (typeof missCauses)[number];

export type Task = { id: string; prompt: string; target: string | null; split: Split };

export type Skill = { name: string; description: string; body: string; dir: string };

export type Suite = { name: string; dir: string; skills: Skill[]; tasks: Task[] };

/** The skill the hook handed the agent before its turn, with the two probabilities the router was that sure. */
export type PreloadRecord = { skill: string; p_fit: number; p_pick: number };

/** One trial: one task run once through one arm. The raw transcript sits beside it as transcripts/<arm>/<task>.<trial>.jsonl. `preload` is present only for an arm that preloads: null when nothing was preloaded. */
export type TrialRecord = {
  suite: string;
  task: string;
  split: Split;
  host: HostId;
  host_version: string;
  model: string;
  arm: ArmId;
  trial: number;
  loaded: string[];
  first_load: string | null;
  answer_chars: number;
  duration_ms: number;
  tool_calls: number;
  exit: number | null;
  error: string | null;
  error_class: ErrorClass | null;
  miss_cause: MissCause | null;
  tokens: number | null;
  hook_fired: boolean | null;
  preload?: PreloadRecord | null;
};

export type ArmStatus = { id: ArmId; status: "run" | "not_run"; reason?: string };

export type RunManifest = {
  schema: "thehivecomb.bench.run.v1";
  suite: string;
  host: HostId;
  host_version: string;
  model: string | null;
  arms: ArmStatus[];
  requested_arms: ArmId[];
  min_turn_ms: number;
  trials: number;
  concurrency?: number;
  split: Split | "all";
  tasks: string[];
  command: string;
  created_at: string;
  finished_at: string | null;
};

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const isHostId = (value: unknown): value is HostId => hostIds.some((id) => id === value);
export const isArmId = (value: unknown): value is ArmId => armIds.some((id) => id === value);
export const isErrorClass = (value: unknown): value is ErrorClass => value === "infrastructure" || value === "outcome";
export const isMissCause = (value: unknown): value is MissCause => missCauses.some((cause) => cause === value);
export const isSplit = (value: unknown): value is Split => value === "dev" || value === "test";
export const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

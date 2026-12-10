import { createHash } from "node:crypto";
import { UsageStore } from "../gateway/usage.js";
import type { Suite } from "./types.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The seed of the pre-registered history: SPEC Amendment 7. Another seed makes another history from the same suite. */
export const rankedHistorySeed = 20261210;
/** The history reaches back this many days from the moment the arm is set up. */
export const historyWindowDays = 30;
/** Successful loads of each skill that a dev task targets. */
export const loadsPerDevTarget = 6;
/** Each skill no task targets gets between these many loads, inclusive, picked by the seed. */
export const backgroundLoadsMin = 2;
export const backgroundLoadsMax = 5;
/** The newest seeded load is this old, so every row lies in the past. */
export const newestLoadAgeMs = 60 * MINUTE;
/** Loads sit in distinct slots this far apart, wider than the minute inside which the gateway drops a load that another skill replaced. */
export const loadSlotMs = 5 * MINUTE;

/** One seeded load: which skill, the hash of its body, and how long before the arm was set up it happened. */
export type HistoryRow = { folder: string; hash: string; agoMs: number };

const slotCount = Math.floor((historyWindowDays * DAY - newestLoadAgeMs) / loadSlotMs);

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function spreadSlots(count: number, taken: Set<number>, random: () => number): number[] {
  const stratum = Math.floor(slotCount / count);
  return Array.from({ length: count }, (_, index) => {
    let slot = index * stratum + Math.floor(random() * stratum);
    while (taken.has(slot)) slot = (slot + 1) % slotCount;
    taken.add(slot);
    return slot;
  });
}

/**
 * A few weeks of use, as a function of the suite and the seed and nothing else: `loadsPerDevTarget` loads of every skill a dev task targets, each load in its own
 * stratum of the window, and a background of loads of the skills no task of either split targets. The test split's targets keep skills out of the background and put none in
 * a row; no test prompt, and no test target, is read into a count, a time or a hash.
 */
export function rankedHistoryRows(suite: Suite, seed: number = rankedHistorySeed): HistoryRow[] {
  const devTargets = [...new Set(suite.tasks.flatMap((task) => (task.split === "dev" && task.target !== null ? [task.target] : [])))].sort();
  const asked = new Set(suite.tasks.flatMap((task) => (task.target === null ? [] : [task.target])));
  const background = suite.skills.map((skill) => skill.name).filter((name) => !asked.has(name)).sort();
  const hashes = new Map(suite.skills.map((skill) => [skill.name, createHash("sha256").update(skill.body).digest("hex").slice(0, 32)]));
  const random = mulberry32(seed);
  const taken = new Set<number>();
  const wanted = [
    ...devTargets.map((folder) => ({ folder, count: loadsPerDevTarget })),
    ...background.map((folder) => ({ folder, count: backgroundLoadsMin + Math.floor(random() * (backgroundLoadsMax - backgroundLoadsMin + 1)) })),
  ];
  return wanted
    .flatMap(({ folder, count }) => spreadSlots(count, taken, random).map((slot): HistoryRow => ({ folder, hash: hashes.get(folder) ?? "", agoMs: newestLoadAgeMs + slot * loadSlotMs })))
    .sort((a, b) => b.agoMs - a.agoMs || a.folder.localeCompare(b.folder));
}

/** The host and harness id the history is written under. The id is well formed but never enrolled in the arm's gateway, so the arm's own harness has no history and the gateway ranks by everyone's. */
export const priorHistoryHost = "claude";
export const priorHistoryHarness = `${priorHistoryHost}-${createHash("sha256").update("thehivecomb.bench.comb-ranked.prior-harness").digest("hex").slice(0, 16)}`;

/** Writes the rows into the gateway's own usage store as loads, `nowMs` minus each row's age. A row the store refuses is an error, never skipped. */
export async function seedHistory(gatewayDir: string, rows: HistoryRow[], nowMs: number = Date.now()): Promise<void> {
  const store = await UsageStore.openWritable(gatewayDir);
  try {
    const before = store.count();
    for (const row of rows) store.record({ host: priorHistoryHost, harness: priorHistoryHarness, folder: row.folder, hash: row.hash, op: "load" }, nowMs - row.agoMs);
    if (store.count() - before !== rows.length) throw new Error("ranked_history_rejected");
  } finally {
    store.close();
  }
}

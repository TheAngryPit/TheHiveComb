import type { Suite } from "./types.js";

export type HistoryRow = { folder: string; hash: string; agoMs: number };

export const rankedHistorySeed = 20261210;

export function rankedHistoryRows(_suite: Suite, _seed: number = rankedHistorySeed): HistoryRow[] {
  return [];
}

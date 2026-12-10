import type { UsageStore } from "./usage.js";

/**
 * How long a harness keeps the ranking it was first shown. An agent session is shorter than this, and an hour of use moves a score
 * with a 14 day half-life by almost nothing, so the only cost of holding is a skill used a moment ago ranking in the next session.
 */
export const snapshotTtlMs = 60 * 60_000;
const maxSnapshots = 64;
const freshLimit = 200;

/**
 * What a harness is shown, computed once: ids, scores and times, never a query or a prompt. `order` is the folders with a score,
 * highest first, ties by folder. `fresh` is the names the harness reported installing or changing recently, newest first.
 */
export type RankSnapshot = { at: number; scores: ReadonlyMap<string, number>; order: readonly string[]; fresh: readonly string[] };

/** Whether a `tools/call`'s params call the search tool. */
export const isSearchCall = (params: unknown): boolean => typeof params === "object" && params !== null && "name" in params && params.name === "search";

export const noRanking: RankSnapshot = { at: 0, scores: new Map(), order: [], fresh: [] };

/** The harness's own scores, or everyone's (`everyone`, as of the same hour) when it has none yet. */
export async function rankSnapshot(store: UsageStore, harness: string, nowMs: number, everyone: () => Promise<ReadonlyMap<string, number>>): Promise<RankSnapshot> {
  const own = await store.skillScores({ nowMs, harness });
  const scores = own.size > 0 ? own : await everyone();
  const order = [...scores].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([folder]) => folder);
  return { at: nowMs, scores, order, fresh: store.freshSkills({ nowMs, harness, limit: freshLimit }) };
}

/**
 * One snapshot per harness, held until `ttlMs` passes or a new session asks for a fresh one, so that a ranking does not shift under
 * a running session as its own loads come in. Building one is the only costly step, so a request that arrives while one is being
 * built waits for it instead of starting another. Everyone's scores, the costliest to compute, are built once per `ttlMs` and shared by
 * every harness that has no history of its own.
 */
export class RankSnapshots {
  private readonly held = new Map<string, RankSnapshot>();
  private readonly building = new Map<string, Promise<RankSnapshot>>();
  private wide: { at: number; scores: Promise<ReadonlyMap<string, number>> } | null = null;

  constructor(private readonly clock: () => number = Date.now, private readonly ttlMs: number = snapshotTtlMs) {}

  private everyone(store: UsageStore): Promise<ReadonlyMap<string, number>> {
    const now = this.clock();
    if (!this.wide || now - this.wide.at >= this.ttlMs) {
      const scores = store.skillScores({ nowMs: now });
      this.wide = { at: now, scores };
      scores.catch(() => { if (this.wide?.scores === scores) this.wide = null; });
    }
    return this.wide.scores;
  }

  async get(harness: string, store: UsageStore, renew = false): Promise<RankSnapshot> {
    const pending = this.building.get(harness);
    if (pending) return pending;
    const held = this.held.get(harness);
    if (held && !renew && this.clock() - held.at < this.ttlMs) return held;
    const build = rankSnapshot(store, harness, this.clock(), () => this.everyone(store)).then((built) => {
      this.held.delete(harness);
      this.held.set(harness, built);
      for (const oldest of this.held.keys()) {
        if (this.held.size <= maxSnapshots) break;
        this.held.delete(oldest);
      }
      return built;
    }).finally(() => { this.building.delete(harness); });
    this.building.set(harness, build);
    return build;
  }
}

import type { DatabaseSync } from "node:sqlite";
import { freshWindowMs, replacedWithinMs, scoreHalfLifeMs, scoreWindowMs } from "../vault/usage-rank.js";

type Row = Record<string, unknown>;
const isScore = (row: Row): row is { folder: string; score: number } => typeof row.folder === "string" && typeof row.score === "number";
const isChange = (row: Row): row is { name: string } => typeof row.name === "string";
const isTime = (row: Row | undefined): row is { at: number } => row !== undefined && typeof row.at === "number";

/**
 * How many rows one step reads. The database is read on the daemon's own thread, so a step is the longest the event loop can be held:
 * tens of milliseconds at this size, where one query over a full table of a million rows held it for seconds.
 */
export const sliceRows = 5_000;
const unbounded = Number.MAX_SAFE_INTEGER;
const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Whether `table` has `column`: a file older than the current schema may lack it. */
export function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((row) => row.name === column);
}

/**
 * Each skill's score at `nowMs`: its successful loads, native reads and resource reads within `scoreWindowMs`, each worth `2^(-age / half-life)`.
 * A load or native read does not count when its harness and agent picked a different skill within `replacedWithinMs` after it. `harness` limits
 * it to one enrolled harness; without it every row counts.
 *
 * The window is read a slice of `sliceRows` rows at a time, in time order, giving the event loop back between slices. Whether a
 * load was replaced is looked up across the whole table, so a load at a slice edge still sees the load that replaced it.
 */
export async function skillScores(db: DatabaseSync, options: { nowMs: number; harness?: string; agentColumn: boolean }): Promise<Map<string, number>> {
  const only = options.harness === undefined ? "" : "AND harness = :harness";
  const sameAgent = options.agentColumn ? "AND later.agent IS earlier.agent" : "";
  const slice = db.prepare(`WITH counted AS (
      SELECT folder, at FROM skill_use AS earlier WHERE op IN ('load', 'native_read') AND at >= :lo AND at < :hi ${only}
        AND NOT (harness IS NOT NULL AND EXISTS (SELECT 1 FROM skill_use AS later WHERE later.op IN ('load', 'native_read') AND later.harness = earlier.harness ${sameAgent}
          AND later.folder <> earlier.folder AND later.at BETWEEN earlier.at AND earlier.at + :replaced AND (later.at > earlier.at OR later.rowid > earlier.rowid)))
      UNION ALL
      SELECT folder, at FROM skill_use WHERE op = 'read_resource' AND at >= :lo AND at < :hi ${only}
    )
    SELECT folder, SUM(power(2.0, -MAX(0, :now - at) / :halfLife)) AS score FROM counted GROUP BY folder`);
  const edge = db.prepare("SELECT at FROM skill_use WHERE at >= ? ORDER BY at LIMIT 1 OFFSET ?");
  const scores = new Map<string, number>();
  let lo = options.nowMs - scoreWindowMs;
  for (;;) {
    const next = edge.get(lo, sliceRows);
    const hi = isTime(next) ? Math.max(next.at, lo + 1) : unbounded;
    const rows = slice.all({ now: options.nowMs, lo, hi, halfLife: scoreHalfLifeMs, replaced: replacedWithinMs, ...(options.harness === undefined ? {} : { harness: options.harness }) });
    for (const row of rows) if (isScore(row)) scores.set(row.folder, (scores.get(row.folder) ?? 0) + row.score);
    if (hi === unbounded) return scores;
    lo = hi;
    await yieldToLoop();
  }
}

/** The names a harness reported installing or changing within `freshWindowMs`, newest change first, at most `limit`. */
export function freshSkills(db: DatabaseSync, options: { nowMs: number; harness: string; limit: number }): string[] {
  return db.prepare(`SELECT name FROM skill_change WHERE harness = :harness AND action IN ('created', 'updated') AND at >= :since
    GROUP BY name ORDER BY MAX(at) DESC, name LIMIT :limit`)
    .all({ harness: options.harness, since: options.nowMs - freshWindowMs, limit: options.limit }).filter(isChange).map((row) => row.name);
}

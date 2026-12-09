const DAY = 86_400_000;

/** A load counts half as much for every 14 days that pass, the half-life of OpenClaw's usage-ranked tool index. */
export const scoreHalfLifeMs = 14 * DAY;

/** A row older than this never counts toward a score. The store keeps rows longer, for the usage summary. */
export const scoreWindowMs = 90 * DAY;

/**
 * A load is dropped from the score when the same harness and agent loads a different skill within this long after it: the first
 * pick was wrong or unused. Not `followWindowMs` (15 minutes, how long a hint stays open to be followed): over that long, a task
 * that uses three skills in a row would credit only the last one.
 */
export const replacedWithinMs = 60_000;

/** A skill installed or changed this recently is fresh, and is owed a place in the listing. */
export const freshWindowMs = 14 * DAY;

/** Use raises a search match by at most this share of its lexical score, so only matches within about 13% of each other can change places. */
export const maxSearchBoost = 0.15;

/** The score at which use earns half of `maxSearchBoost`: a skill loaded about three times lately. Past that, more use barely adds. */
export const halfBoostScore = 3;

/** A lexical match score with use blended in. It never turns zero into a match, and never raises a score by more than `maxSearchBoost`. */
export function blendUse(lexical: number, use: number): number {
  if (!(lexical > 0) || !(use > 0)) return lexical;
  return lexical * (1 + maxSearchBoost * (use / (use + halfBoostScore)));
}

/** The share of a full listing that fresh skills may take, the new-tool reserve of OpenClaw's usage-ranked tool index. */
export const freshShare = 0.2;

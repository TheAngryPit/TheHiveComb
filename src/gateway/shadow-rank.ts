import { scoreHalfLifeMs, scoreWindowMs } from "../vault/usage-rank.js";

export type ShadowRankRow = { skill: string; revision: string; score: number; runs: number; rank: number };
export type ShadowCounts = { receipts: number; eligible: number; undelivered: number; incomplete_revision: number; missing_run: number; unfinished_run: number; duplicate: number };
export type ShadowEvidence = { counts: ShadowCounts; rows: Array<{ skill: string; revision: string; score: number; runs: number }> };
export type ShadowRanking = {
  window_days: number;
  half_life_days: number;
  formula: string;
  revisions_total: number;
  revisions_omitted: number;
  counts: ShadowCounts;
  rows: ShadowRankRow[];
  skills: Array<{ skill: string; score: number; revisions: number; rank: number }>;
};
export type ShadowComparison = {
  current: Array<{ skill: string; score: number; rank: number }>;
  comparison: Array<{ skill: string; current_rank: number | null; shadow_rank: number | null; shadow_score: number }>;
};

const DAY = 86_400_000;
export function shadowRank(evidence: ShadowEvidence, limit = 100): ShadowRanking {
  const ordered = [...evidence.rows].sort((a, b) => b.score - a.score || a.skill.localeCompare(b.skill) || a.revision.localeCompare(b.revision));
  const skills = new Map<string, { skill: string; score: number; revisions: number }>();
  for (const row of ordered) {
    const skill = skills.get(row.skill) ?? { skill: row.skill, score: 0, revisions: 0 };
    skill.score += row.score;
    skill.revisions += 1;
    skills.set(row.skill, skill);
  }
  const rankedSkills = [...skills.values()].sort((a, b) => b.score - a.score || a.skill.localeCompare(b.skill));
  return {
    window_days: scoreWindowMs / DAY,
    half_life_days: scoreHalfLifeMs / DAY,
    formula: "one exponentially decayed point per unique completed run, skill and revision; no short replacement penalty",
    revisions_total: ordered.length,
    revisions_omitted: Math.max(0, ordered.length - limit),
    counts: evidence.counts,
    rows: ordered.slice(0, limit).map((row, index) => ({ ...row, rank: index + 1 })),
    skills: rankedSkills.map((row, index) => ({ ...row, rank: index + 1 })),
  };
}

export function compareShadowRanks(currentScores: ReadonlyMap<string, number>, shadow: ShadowRanking): ShadowComparison {
  const current = [...currentScores].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([skill, score], index) => ({ skill, score, rank: index + 1 }));
  const currentRank = new Map(current.map((row) => [row.skill, row.rank]));
  const shadowRankBySkill = new Map(shadow.skills.map((row) => [row.skill, row.rank]));
  const names = new Set([...current.map((row) => row.skill), ...shadow.skills.map((row) => row.skill)]);
  const shadowBySkill = new Map(shadow.skills.map((row) => [row.skill, row.score]));
  const comparison = [...names].sort((a, b) => a.localeCompare(b)).map((skill) => ({
    skill, current_rank: currentRank.get(skill) ?? null, shadow_rank: shadowRankBySkill.get(skill) ?? null,
    shadow_score: shadowBySkill.get(skill) ?? 0,
  }));
  return { current, comparison };
}

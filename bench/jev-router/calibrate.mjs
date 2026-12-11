import { readRows } from "./summarize.mjs";

const scores = {
  p_pick: (s) => s.p_pick,
  p_fit: (s) => s.p_fit,
  min_pick_fit: (s) => Math.min(s.p_pick, s.p_fit ?? 0),
  min_all: (s) => Math.min(s.p_pick, s.p_fit ?? 0, s.fits_pick ?? 1),
};

const bands = [[0, 0.5], [0.5, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 0.95], [0.95, 0.99], [0.99, 1.0001]];

export function wilsonLower(k, n, z = 1.96) {
  if (!n) return null;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return (centre - margin) / denom;
}

const pct = (x) => (x === null || x === undefined ? "-" : `${(x * 100).toFixed(1)}%`);

export function calibrate(rows, scoreName = "p_pick") {
  const gated = scoreName.startsWith("gated:");
  const score = scores[gated ? scoreName.slice(6) : scoreName];
  const scored = rows.filter((r) => r.signals?.raw_pick && !r.error && (!gated || (r.signals.p_fit ?? 0) >= 0.7)).map((r) => ({
    id: r.id, s: score(r.signals), right: r.signals.raw_pick === r.target, kind: r.kind,
  }));
  const table = bands.map(([lo, hi]) => {
    const inside = scored.filter((x) => x.s >= lo && x.s < hi);
    const right = inside.filter((x) => x.right).length;
    return { band: `${lo.toFixed(2)}-${Math.min(hi, 1).toFixed(2)}`, n: inside.length, right, rate: inside.length ? right / inside.length : null, null_tasks: inside.filter((x) => x.kind === "null").length };
  });
  const thresholds = {};
  const targetsTotal = rows.filter((r) => r.kind === "target").length;
  for (const goal of [0.9, 0.95]) {
    const candidates = [...new Set(scored.map((x) => x.s))].sort((a, b) => a - b);
    const found = candidates.find((t) => {
      const above = scored.filter((x) => x.s >= t);
      return above.length > 0 && above.filter((x) => x.right).length / above.length >= goal;
    });
    if (found === undefined) { thresholds[goal] = null; continue; }
    const above = scored.filter((x) => x.s >= found);
    const right = above.filter((x) => x.right).length;
    thresholds[goal] = { threshold: found, n: above.length, right, rate: right / above.length, wilson_lower: wilsonLower(right, above.length), coverage_of_targets: right / targetsTotal };
  }
  return { score: scoreName, n: scored.length, table, thresholds };
}

export function render(result) {
  const lines = [`Score: ${result.score}, ${result.n} decisions (null tasks count as wrong when a skill is picked)`, "", "| band | n | right | right rate | of which null tasks |", "| --- | ---: | ---: | ---: | ---: |"];
  for (const row of result.table) lines.push(`| ${row.band} | ${row.n} | ${row.right} | ${pct(row.rate)} | ${row.null_tasks} |`);
  lines.push("");
  for (const goal of ["0.9", "0.95"]) {
    const t = result.thresholds[goal];
    lines.push(t ? `Lowest cut with cumulative right rate >= ${goal}: ${result.score} >= ${t.threshold.toFixed(3)}; n=${t.n}, right=${t.right} (${pct(t.rate)}, Wilson 95% lower bound ${pct(t.wilson_lower)}), preloads ${pct(t.coverage_of_targets)} of target tasks correctly` : `No cut reaches ${goal}`);
  }
  return lines.join("\n");
}

if (import.meta.main) {
  const [file, scoreName = "p_pick"] = process.argv.slice(2);
  const rows = readRows(file);
  const result = calibrate(rows, scoreName);
  console.log(render(result));
  if (process.argv.includes("--json")) console.log(JSON.stringify(result));
}

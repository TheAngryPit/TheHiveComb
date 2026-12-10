export type Rate = { k: number; n: number; p: number | null; lo: number | null; hi: number | null };

const z = 1.959963984540054;

/** A proportion with its Wilson 95% interval; an empty denominator has no rate. */
export function rate(k: number, n: number): Rate {
  if (n === 0) return { k, n, p: null, lo: null, hi: null };
  const p = k / n;
  const denominator = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
  return { k, n, p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export const percent = (value: number) => `${Math.round(value * 1000) / 10}%`;

export function formatRate(value: Rate): string {
  if (value.p === null || value.lo === null || value.hi === null) return "n/a";
  return `${value.k}/${value.n} (${percent(value.p)}) [${percent(value.lo)} to ${percent(value.hi)}]`;
}

/** The intervals of two rates do not overlap: the only condition under which the report calls a difference. */
export function separated(a: Rate, b: Rate): boolean {
  if (a.lo === null || a.hi === null || b.lo === null || b.hi === null) return false;
  return a.lo > b.hi || b.lo > a.hi;
}

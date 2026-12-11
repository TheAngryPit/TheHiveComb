import { loadSuite, loadLibrary, bm25Index, bm25Search } from "./lib.mjs";

const split = process.argv[2] ?? "dev";
if (split !== "dev" && process.env.ALLOW_NON_DEV !== "1") throw new Error("retrieval tuning is dev only; set ALLOW_NON_DEV=1 for the final report");
const { dir, tasks } = loadSuite(split);
const { vault, skills } = await loadLibrary(dir);
const index = bm25Index(skills);
const targeted = tasks.filter((t) => t.target);
const ks = [1, 3, 5, 8, 10, 12, 15];
const rows = { shipped: Object.fromEntries(ks.map((k) => [k, 0])), bm25: Object.fromEntries(ks.map((k) => [k, 0])) };
const misses = [];
for (const task of targeted) {
  const shipped = vault.search(task.prompt, 15).candidates.map((c) => c.name);
  const mine = bm25Search(index, task.prompt, 15).map((c) => c.skill.name);
  for (const k of ks) {
    if (shipped.slice(0, k).includes(task.target)) rows.shipped[k] += 1;
    if (mine.slice(0, k).includes(task.target)) rows.bm25[k] += 1;
  }
  const at = mine.indexOf(task.target);
  if (at < 0 || at >= 8) misses.push({ id: task.id, target: task.target, bm25_rank: at < 0 ? null : at + 1, shipped_rank: shipped.indexOf(task.target) < 0 ? null : shipped.indexOf(task.target) + 1 });
}
console.log(JSON.stringify({ split, targets: targeted.length, recallAtK: rows, misses }, null, 1));

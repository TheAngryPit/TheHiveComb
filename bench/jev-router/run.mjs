import { fanout, historyIndex } from './fanout.mjs';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { here, loadSuite, loadLibrary, makeJev, bm25Index, recordRun, callsSoFar, budgetCap } from "./lib.mjs";
import { runBaseline, runVariant, variantConfigs } from "./variants.mjs";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")).map(([k, v]) => [k, v ?? "1"]));
const router = args.router ?? "baseline";
const split = args.split ?? "dev";
const only = args.only ? new Set(args.only.split(",")) : null;
const dry = args.dry === "1";
if (split === "test" && process.env.FINAL_TEST !== "1") throw new Error("test split runs once, for the final report: set FINAL_TEST=1");
const history = router === "fanout" ? historyIndex() : null;
if (!history && router !== "baseline" && !Object.hasOwn(variantConfigs, router)) throw new Error(`unknown router ${router}`);

if (!["dev", "test"].includes(split)) throw new Error("expected dev or test");
if (args.tag !== undefined && !/^[a-zA-Z0-9_-]+$/.test(args.tag)) throw new Error("invalid run tag");

const { dir, tasks: all } = loadSuite(split);
const tasks = only ? all.filter((t) => only.has(t.id)) : all;
const { skills, vault } = await loadLibrary(dir);
const index = bm25Index(skills);
const outDir = path.join(here, "runs");
mkdirSync(outDir, { recursive: true });
const stem = args.tag ? `${router}.${split}.${args.tag}` : `${router}.${split}`;
const rowsFile = path.join(outDir, `${stem}.jsonl`);
const payloadFile = path.join(outDir, `${stem}.first-payload.json`);
if (existsSync(payloadFile) || existsSync(rowsFile)) throw new Error("Run exists. Choose a fresh --tag before running.");
writeFileSync(rowsFile, "", { flag: "wx" });

const used = callsSoFar();
console.error(`router=${router} split=${split} tasks=${tasks.length} calls so far=${used} cap=${budgetCap}${dry ? " DRY" : ""}`);

let total = 0;
let firstPayload = null;
for (const task of tasks) {
  const jev = makeJev(history ? { dry, maxAttempts: 1 } : { dry });
  const started = performance.now();
  let result;
  try {
    result = history ? await fanout({ task, skills, history, jev }) : router === "baseline" ? await runBaseline({ task, skills, jev }) : await runVariant(router, { task, skills, index, jev });
  } catch (error) {
    result = { error: String(error.message ?? error) };
  }
  const ms = Math.round(performance.now() - started);
  total += jev.state.calls;
  firstPayload ??= jev.state.log[0];
  const kind = task.target ? "target" : "null";
  const row = {
    id: task.id, split, router, kind, target: task.target,
    chosen: result.chosen ?? null,
    correct: result.error ? false : task.target ? result.chosen === task.target : result.chosen === null || result.chosen === undefined,
    jev_calls: jev.state.calls, jev_questions: jev.state.questions, ms,
    ...result,
  };
  appendFileSync(rowsFile, `${JSON.stringify(row)}\n`);
  if (args.verbose) console.error(task.id, kind, task.target ?? "-", "->", row.chosen ?? "null", row.correct ? "ok" : "MISS", row.why ?? row.error ?? "", ms);
}

if (!dry) recordRun({ router, split, tag: args.tag ?? null, tasks: tasks.length, calls: total });
if (firstPayload) writeFileSync(payloadFile, JSON.stringify({ task: tasks[0]?.id, payload: firstPayload }, null, 1), { flag: "wx" });
console.error(`done: ${tasks.length} tasks, ${total} Jev calls, total ledger ${callsSoFar()}`);

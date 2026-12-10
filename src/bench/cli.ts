import path from "node:path";
import { fileURLToPath } from "node:url";
import { doctor, doctorText } from "./doctor.js";
import { parseBenchArgs } from "./options.js";
import { reportRun } from "./report.js";
import { benchRun, quote, type Io } from "./run.js";
import { loadSuite, shippedSuiteDir, suiteProblems } from "./suite.js";

const usage = [
  "Usage: thehivecomb bench doctor [--host claude|codex] [--json]",
  "         Which hosts and arms can run on this machine, and why not.",
  "       thehivecomb bench run --host claude|codex [--arms all|native,native-index,comb,comb-hook,comb-jev,comb-ranked,comb-preload,executor,skillrouter] [--trials 3] [--concurrency 1] [--dry-run] [--out <dir>]",
  "         Run the suite on your own host login. --dry-run prints the plan and the number of host calls, and runs nothing.",
  "         --concurrency <1-16> runs that many trials at a time on the same model, each in its own folder; more at once can hit your account's rate limit.",
  "         Also: --split test|dev|all, --tasks <ids>, --model <name>, --max-trials <n>, --timeout-s <n>, --retry-errors, --json,",
  "         --claude-bin, --codex-bin, --skillrouter-bin, --executor-bin, --executor-app <slug>, --executor-home <dir>, --codex-auth-file, --typesafe-key-file <path> (the comb-jev and comb-preload arms), --typesafe-base-url <url>, --skip-auth-check, --suite <dir|v1|v2> (v1 and v2 name the suites that ship in bench/suite; write ./v2 for a local folder of that name).",
  "       thehivecomb bench report <run-dir> [--json]",
  "         A table and JSON recomputed from the run's raw records.",
  "       thehivecomb bench suite [--suite <dir|v1|v2>]",
  "         Check that a suite follows the rules of suite v1.",
  "",
].join("\n");

const cliPath = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "cli.js");

/** `thehivecomb bench doctor|run|report|suite`. */
export async function runBench(argv: string[], env: NodeJS.ProcessEnv = process.env, io: Io = { out: (text) => process.stdout.write(text), err: (text) => process.stderr.write(text) }): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help" || command === "-h" || command === "help") { io.out(usage); return command === undefined ? 2 : 0; }
  const options = parseBenchArgs(rest);
  if (typeof options === "string") { io.err(`${options}\n\n${usage}`); return 2; }
  if (command === "doctor") {
    const hosts = await doctor(options, env, cliPath());
    io.out(options.json ? `${JSON.stringify({ schema_version: "thehivecomb.bench.doctor.v1", hosts })}\n` : doctorText(hosts));
    return 0;
  }
  if (command === "run") return benchRun(options, env, cliPath(), `thehivecomb bench ${argv.map(quote).join(" ")}`, io);
  if (command === "report") {
    const dir = options.positional[0];
    if (!dir) { io.err(`bench report needs a run directory.\n\n${usage}`); return 2; }
    const result = await reportRun(path.resolve(dir));
    if (typeof result === "string") { io.err(`${result}\n`); return 1; }
    io.out(options.json ? `${JSON.stringify(result.report, null, 2)}\n` : result.markdown);
    return 0;
  }
  if (command === "suite") {
    const suite = await loadSuite(options.suite ?? shippedSuiteDir()).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
    if (typeof suite === "string") { io.err(`${suite}\n`); return 1; }
    const problems = suiteProblems(suite);
    io.out(`${suite.name}: ${suite.skills.length} skills, ${suite.tasks.length} tasks (${suite.tasks.filter((task) => task.split === "test").length} test, ${suite.tasks.filter((task) => task.target === null).length} with no target)\n`);
    for (const problem of problems) io.err(`problem: ${problem}\n`);
    return problems.length === 0 ? 0 : 1;
  }
  io.err(`Unknown bench command: ${command}\n\n${usage}`);
  return 2;
}

import { spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { adapters, denyOtherArms, writeArmSettings, type ArmAdapter, type ArmRuntime } from "./arms.js";
import { armOptionsFrom, inspectHost } from "./doctor.js";
import { authFor, findBins, hostLabels, trialCommand } from "./hosts.js";
import type { BenchOptions } from "./options.js";
import { appendRecord, manifestFile, preloadLedgerCopy, readManifest, readRecords, transcriptFile, trialKey, writeManifest } from "./records.js";
import { missCause } from "./cause.js";
import { classifyEnding } from "./outcome.js";
import { loadSuite, selectTasks, shippedSuiteDir, suiteProblems } from "./suite.js";
import { detectLoads, parseTranscript, preloadFrom } from "./transcript.js";
import type { ArmId, ArmStatus, HostId, RunManifest, Suite, Task, TrialRecord } from "./types.js";

export type Io = { out: (text: string) => void; err: (text: string) => void };

const maxTurns = 8;

type Execution = { stdout: string; stderr: string; exit: number | null; durationMs: number; timedOut: boolean };

type Live = { children: Set<ChildProcess>; aborted: boolean };

const exited = (child: ChildProcess): Promise<void> => {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const hard = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("close", () => { clearTimeout(hard); resolve(); });
  });
};

async function inTrialDir<T>(runtime: ArmRuntime, use: (workDir: string) => Promise<T>): Promise<T> {
  const workDir = await fs.mkdtemp(path.join(runtime.workRoot, "trial-"));
  try { return await use(workDir); } finally { await fs.rm(workDir, { recursive: true, force: true }); }
}

function execute(bin: string, args: string[], runtime: ArmRuntime, workDir: string, timeoutMs: number, live: Live): Promise<Execution> {
  return new Promise((resolve) => {
    const started = Date.now();
    if (live.aborted) { resolve({ stdout: "", stderr: "", exit: null, durationMs: 0, timedOut: false }); return; }
    const child = spawn(bin, args, { cwd: workDir, env: runtime.env, stdio: ["ignore", "pipe", "pipe"] });
    live.children.add(child);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (chunk: Buffer) => { if (stdout.length < 32_000_000) stdout += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-4000); });
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 5000).unref(); }, timeoutMs);
    child.once("error", (error) => { clearTimeout(timer); live.children.delete(child); resolve({ stdout, stderr: `${stderr}${error.message}`, exit: null, durationMs: Date.now() - started, timedOut }); });
    child.once("close", (code) => { clearTimeout(timer); live.children.delete(child); resolve({ stdout, stderr, exit: code, durationMs: Date.now() - started, timedOut }); });
  });
}

const gatewayHintsInFlight = 4;

const inFlightLimit = (arm: ArmId): number => (arm === "comb-hook" || arm === "comb-jev" || arm === "comb-ranked" || arm === "comb-preload" ? gatewayHintsInFlight : Infinity);

const lineCount = async (file: string): Promise<number> => (await fs.readFile(file, "utf8").catch(() => "")).split("\n").filter((line) => line.trim() !== "").length;

async function keepPreloadLedger(runtime: ArmRuntime, arm: ArmId, outDir: string, skip: number): Promise<void> {
  if (runtime.preloadLedger === undefined) return;
  const rows = (await fs.readFile(runtime.preloadLedger, "utf8").catch(() => "")).split("\n").filter((line) => line.trim() !== "").slice(skip);
  if (rows.length === 0) return;
  const file = preloadLedgerCopy(outDir, arm);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, `${rows.join("\n")}\n`);
}

async function inParallel(trials: Trial[], concurrency: number, run: (trial: Trial) => Promise<void>): Promise<void> {
  const inFlight = new Map<ArmId, number>();
  let next = 0;
  let running = 0;
  const state: { failure: { error: unknown } | null } = { failure: null };
  await new Promise<void>((resolve) => {
    const pump = (): void => {
      while (state.failure === null && next < trials.length && running < concurrency) {
        const trial = trials[next]!;
        if ((inFlight.get(trial.arm) ?? 0) >= inFlightLimit(trial.arm)) break;
        next += 1;
        running += 1;
        inFlight.set(trial.arm, (inFlight.get(trial.arm) ?? 0) + 1);
        run(trial).catch((error: unknown) => { state.failure ??= { error }; }).finally(() => {
          running -= 1;
          inFlight.set(trial.arm, (inFlight.get(trial.arm) ?? 1) - 1);
          pump();
        });
      }
      if (running === 0 && (state.failure !== null || next >= trials.length)) resolve();
    };
    pump();
  });
  if (state.failure !== null) throw state.failure.error;
}

type Trial = { arm: ArmId; task: Task; trial: number };

/** Every arm sees every task before the next trial starts, and the arm order rotates, so drift in the host's speed or load does not favor one arm. */
export function trialOrder(arms: ArmId[], tasks: Task[], trials: number): Trial[] {
  const order: Trial[] = [];
  for (let trial = 1; trial <= trials; trial += 1) {
    tasks.forEach((task, taskIndex) => {
      for (let offset = 0; offset < arms.length; offset += 1) order.push({ arm: arms[(taskIndex + trial + offset) % arms.length]!, task, trial });
    });
  }
  return order;
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

function mismatch(previous: RunManifest, next: RunManifest): string | null {
  if (previous.suite !== next.suite) return "suite";
  if (previous.host !== next.host) return "host";
  if (previous.host_version !== next.host_version) return "host version";
  if (previous.model !== next.model) return "model";
  if (previous.trials !== next.trials) return "trials";
  if ((previous.concurrency ?? 1) !== (next.concurrency ?? 1)) return "concurrency";
  if (previous.min_turn_ms !== next.min_turn_ms) return "turn-time floor";
  if (previous.split !== next.split) return "split";
  if (!sameList(previous.tasks, next.tasks)) return "tasks";
  if (!sameList(previous.requested_arms, next.requested_arms)) return "arms";
  return null;
}

type Plan = { suite: Suite; tasks: Task[]; host: HostId; hostVersion: string; hostBin: string; statuses: ArmStatus[]; runnable: ArmId[]; total: number };

export const quote = (argument: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(argument) ? argument : `'${argument.replace(/'/g, `'\\''`)}'`);

async function plan(options: BenchOptions, env: NodeJS.ProcessEnv, cliPath: string, io: Io): Promise<Plan | number> {
  const host = options.host ?? "claude";
  if (host === "codex" && options.model === null) { io.err("Codex does not report its model in its --json output, so pass --model <name> and the report can state it.\n"); return 2; }
  let suite: Suite;
  try { suite = await loadSuite(options.suite ?? shippedSuiteDir()); } catch (error) {
    io.err(`Cannot read the suite: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  for (const problem of suiteProblems(suite)) io.err(`warning: suite ${suite.name}: ${problem}\n`);
  const tasks = selectTasks(suite, options.split, options.tasks);
  const unknown = (options.tasks ?? []).filter((id) => !suite.tasks.some((task) => task.id === id));
  if (unknown.length > 0) { io.err(`No such task in the suite: ${unknown.join(", ")}\n`); return 2; }
  if (tasks.length === 0) { io.err("No tasks selected: check --split and --tasks.\n"); return 2; }
  const bins = await findBins(options.bins);
  const info = await inspectHost(host, bins, options, armOptionsFrom(options, env, cliPath), suite);
  if (!info.bin) { io.err(`${hostLabels[host]} is not installed on this machine, so there is nothing to benchmark. Run \`thehivecomb bench doctor\` for details.\n`); return 1; }
  const statuses = options.arms.map((id): ArmStatus => {
    const arm = info.arms.find((entry) => entry.id === id);
    return arm?.ok ? { id, status: "run" } : { id, status: "not_run", reason: arm?.reason ?? "unknown arm" };
  });
  const runnable = statuses.filter((status) => status.status === "run").map((status) => status.id);
  if (info.version === null) { io.err(`Could not read the ${hostLabels[host]} version (\`${info.bin} --version\` gave nothing), and a run without a host version cannot be reported.\n`); return 1; }
  return { suite, tasks, host, hostVersion: info.version, hostBin: info.bin, statuses, runnable, total: runnable.length * tasks.length * options.trials };
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function dryRunText(options: BenchOptions, p: Plan, done: number): string {
  const label = hostLabels[p.host];
  const lines = [
    "TheHiveComb bench run (dry run: nothing was run and nothing was written)",
    `  Suite        ${p.suite.name}: ${p.suite.skills.length} skills, ${p.tasks.length} ${options.split} tasks (${p.tasks.filter((task) => task.target === null).length} with no target)`,
    `  Host         ${label} ${p.hostVersion} at ${p.hostBin}`,
    `  Arms         ${p.statuses.map((status) => status.status === "run" ? status.id : `${status.id} (not_run: ${status.reason})`).join("\n               ")}`,
    `  Trials       ${options.trials} per task per arm, ${options.concurrency} at a time`,
    `  Host calls   ${p.total} (${p.tasks.length} tasks x ${p.runnable.length} arms x ${options.trials} trials): each is one short planning-only turn on your own ${label} login, and it counts against that account's usage`,
  ];
  if (done > 0) lines.push(`  Already done ${done} of ${p.total} in the run directory, which a real run would skip`);
  return `${lines.join("\n")}\n`;
}

function summarize(records: TrialRecord[], total: number): string {
  const infrastructure = records.filter((record) => record.error_class === "infrastructure").length;
  const outcome = records.filter((record) => record.error_class === "outcome").length;
  const notes = [infrastructure > 0 ? `${infrastructure} infrastructure error${infrastructure === 1 ? "" : "s"}, which no rate counts` : "", outcome > 0 ? `${outcome} that ended on a timeout, max turns or a host error after real work, which stay in the rates` : ""].filter(Boolean);
  return `${records.length} of ${total} trials recorded${notes.length > 0 ? `, ${notes.join("; ")}` : ""}.`;
}

export async function benchRun(options: BenchOptions, env: NodeJS.ProcessEnv, cliPath: string, commandText: string, io: Io): Promise<number> {
  const planned = await plan(options, env, cliPath, io);
  if (typeof planned === "number") return planned;
  const outDir = options.out ?? path.resolve("bench-runs", `${stamp()}-${planned.host}`);
  const present = await fs.readdir(outDir).catch((): string[] => []);
  if (present.length > 0 && !present.includes("run.json")) {
    io.err(`${outDir} is not empty and holds no bench run, so the bench will not write there. Use an empty or new --out.\n`);
    return 2;
  }
  const existing = await readRecords(outDir);
  const doneKeys = new Set(existing.filter((record) => options.retryErrors ? record.error_class !== "infrastructure" : true).map((record) => trialKey(record.arm, record.task, record.trial)));
  if (options.dryRun) {
    if (options.json) {
      io.out(`${JSON.stringify({ status: "dry_run", suite: planned.suite.name, host: planned.host, host_version: planned.hostVersion, split: options.split, tasks: planned.tasks.map((task) => task.id), arms: planned.statuses, trials: options.trials, concurrency: options.concurrency, host_calls: planned.total, already_done: doneKeys.size })}\n`);
    } else io.out(dryRunText(options, planned, doneKeys.size));
    return 0;
  }
  const armOptions = armOptionsFrom(options, env, cliPath);
  const auth = authFor(planned.host, env, options.codexAuthFile);
  if (!auth.ok && !options.skipAuthCheck) {
    io.err(`${hostLabels[planned.host]} has no sign-in the bench can pass on: ${auth.next}\nIf your host signs in some other way, forward its variables with THEHIVECOMB_BENCH_ENV and add --skip-auth-check.\n`);
    return 1;
  }
  if (planned.runnable.length === 0) { io.err("No arm can run here. Run `thehivecomb bench doctor` to see why.\n"); return 1; }

  const manifest: RunManifest = {
    schema: "thehivecomb.bench.run.v1", suite: planned.suite.name, host: planned.host, host_version: planned.hostVersion, model: options.model, arms: planned.statuses,
    requested_arms: options.arms, min_turn_ms: options.minTurnMs, trials: options.trials, concurrency: options.concurrency, split: options.split, tasks: planned.tasks.map((task) => task.id), command: commandText,
    created_at: new Date().toISOString(), finished_at: null,
  };
  const previous = await readManifest(outDir);
  if (previous) {
    const differs = mismatch(previous, manifest);
    if (differs) { io.err(`${outDir} holds a run with a different ${differs}. Use another --out, or the same options to continue it.\n`); return 2; }
    manifest.created_at = previous.created_at;
    manifest.command = previous.command;
  } else if (await fs.stat(manifestFile(outDir)).then(() => true, () => false)) { io.err(`${manifestFile(outDir)} is not a bench run file.\n`); return 2; }
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(path.join(outDir, "tasks.jsonl"), `${planned.tasks.map((task) => JSON.stringify(task)).join("\n")}\n`);

  const runtimes = new Map<ArmId, ArmRuntime>();
  const tmpBase = await fs.realpath(os.tmpdir());
  const runRoot = await fs.mkdtemp(path.join(tmpBase, "thehivecomb-bench-arms-"));
  const armDirOf = (id: ArmId) => path.join(runRoot, id);
  const live: Live = { children: new Set(), aborted: false };
  const cleanup = async () => {
    for (const runtime of runtimes.values()) await runtime.stop().catch(() => undefined);
    await fs.rm(runRoot, { recursive: true, force: true });
  };
  const onSignal = (signal: NodeJS.Signals) => {
    live.aborted = true;
    void (async () => {
      const children = [...live.children];
      for (const child of children) child.kill("SIGTERM");
      await Promise.all(children.map(exited));
      await cleanup();
      process.exit(signal === "SIGINT" ? 130 : 143);
    })();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  const unreachable = () => new Promise<number>(() => undefined);
  const adapterFor = (id: ArmId): ArmAdapter => adapters.find((adapter) => adapter.id === id)!;
  try {
    const bins = await findBins(options.bins);
    const hasTrials = (id: ArmId) => existing.some((record) => record.arm === id);
    const stranded: ArmId[] = [];
    for (const status of manifest.arms) {
      if (status.status !== "run") continue;
      io.out(`Setting up ${status.id}\n`);
      try {
        runtimes.set(status.id, await adapterFor(status.id).setup({ host: planned.host, bins, suite: planned.suite, armDir: armDirOf(status.id), options: armOptions }));
      } catch (error) {
        const reason = `setup failed: ${error instanceof Error ? error.message : String(error)}`;
        io.err(`${status.id}: ${reason}\n`);
        if (hasTrials(status.id)) stranded.push(status.id);
        else { status.status = "not_run"; status.reason = reason; }
      }
    }
    const starting = manifest.arms.filter((status) => status.status === "run" || runtimes.has(status.id)).map((status) => status.id);
    for (const id of runtimes.keys()) await writeArmSettings(planned.host, armDirOf(id), [...denyOtherArms(starting.filter((other) => other !== id).map(armDirOf)), ...(runtimes.get(id)?.privateFiles ?? []).map((file) => `Read(/${file})`)]);
    const canarySkill = planned.suite.skills[0]!;
    const canaryModels: string[] = [];
    const canaryRows = new Map<ArmId, number>();
    for (const status of manifest.arms) {
      const runtime = runtimes.get(status.id);
      if (status.status !== "run" || !runtime || hasTrials(status.id)) continue;
      io.out(`Checking that ${status.id} shows loads\n`);
      const run = await inTrialDir(runtime, (workDir) => {
        const command = trialCommand(planned.host, `Use the skill named "${canarySkill.name}" and tell me what its first step is.`, { model: options.model, workDir, mcpServers: runtime.mcpServers, blockedMcpTools: runtime.blockedMcpTools ?? [], maxTurns });
        return execute(planned.hostBin, command.args, runtime, workDir, options.timeoutSeconds * 1000, live);
      });
      if (live.aborted) return unreachable();
      const parsed = parseTranscript(planned.host, run.stdout);
      if (parsed.model) canaryModels.push(parsed.model);
      const ending = classifyEnding({ timedOut: run.timedOut, timeoutSeconds: options.timeoutSeconds, durationMs: run.durationMs, minTurnMs: options.minTurnMs, exit: run.exit, stderr: run.stderr, parsed, expectedMcp: runtime.mcpServers });
      await fs.mkdir(path.join(outDir, "transcripts", status.id), { recursive: true });
      await fs.writeFile(path.join(outDir, "transcripts", status.id, "canary.jsonl"), run.stdout);
      if (runtime.preloadLedger !== undefined) canaryRows.set(status.id, await lineCount(runtime.preloadLedger));
      const preloaded = runtime.preloadLedger === undefined ? null : preloadFrom(parsed.hookOutputs);
      const shown = detectLoads(parsed.outputs, [canarySkill]).length > 0 || preloaded?.skill === canarySkill.name;
      if (!shown || ending.errorClass === "infrastructure") {
        status.status = "not_run";
        status.reason = ending.errorClass === "infrastructure" ? `load not observable on this host (the canary hit an infrastructure error: ${ending.error})` : "load not observable on this host";
        io.err(`${status.id}: ${status.reason}\n`);
        await runtime.stop().catch(() => undefined);
        runtimes.delete(status.id);
      }
    }
    await writeManifest(outDir, manifest);
    const active = manifest.arms.filter((status) => status.status === "run" && !stranded.includes(status.id)).map((status) => status.id);
    if (active.length === 0) { io.err("No arm could be set up.\n"); return 1; }
    const runModel = options.model ?? canaryModels[0] ?? existing[0]?.model ?? null;
    if (runModel === null) { io.err(`${hostLabels[planned.host]} did not report its model, and a run without a model cannot be reported. Pass --model <name>.\n`); return 1; }
    const order = trialOrder(active, planned.tasks, options.trials);
    const todo = order.filter((trial) => !doneKeys.has(trialKey(trial.arm, trial.task.id, trial.trial)));
    const limit = options.maxTrials ?? todo.length;
    let ran = 0;
    let writing: Promise<void> = Promise.resolve();
    const runTrial = async (trial: Trial): Promise<void> => {
      const runtime = runtimes.get(trial.arm)!;
      const run = await inTrialDir(runtime, (workDir) => {
        const command = trialCommand(planned.host, trial.task.prompt, { model: options.model, workDir, mcpServers: runtime.mcpServers, blockedMcpTools: runtime.blockedMcpTools ?? [], maxTurns });
        return execute(planned.hostBin, command.args, runtime, workDir, options.timeoutSeconds * 1000, live);
      }).catch(async (error: unknown) => {
        if (live.aborted) await unreachable();
        throw error;
      });
      if (live.aborted) { await unreachable(); return; }
      const parsed = parseTranscript(planned.host, run.stdout);
      const loaded = detectLoads(parsed.outputs, planned.suite.skills);
      const preload = runtime.preloadLedger === undefined ? undefined : preloadFrom(parsed.hookOutputs);
      const given = preload === undefined || preload === null || loaded.includes(preload.skill) ? loaded : [...loaded, preload.skill];
      const ending = classifyEnding({ timedOut: run.timedOut, timeoutSeconds: options.timeoutSeconds, durationMs: run.durationMs, minTurnMs: options.minTurnMs, exit: run.exit, stderr: run.stderr, parsed, expectedMcp: runtime.mcpServers });
      const record: TrialRecord = {
        suite: planned.suite.name, task: trial.task.id, split: trial.task.split, host: planned.host, host_version: planned.hostVersion, model: parsed.model ?? runModel,
        arm: trial.arm, trial: trial.trial, loaded, first_load: loaded[0] ?? null, answer_chars: parsed.answer.length, duration_ms: run.durationMs, tool_calls: parsed.toolCalls,
        exit: run.exit, error: ending.error, error_class: ending.errorClass,
        tokens: parsed.tokens, hook_fired: parsed.hookFired, ...(preload === undefined ? {} : { preload }),
        miss_cause: ending.errorClass === "infrastructure" ? null : missCause({ target: trial.task.target, loaded: given, calls: parsed.calls, results: parsed.results, listsSkills: runtime.listsSkills, mcpServers: runtime.mcpServers }),
      };
      const file = transcriptFile(outDir, trial.arm, trial.task.id, trial.trial);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, run.stdout);
      writing = writing.then(() => appendRecord(outDir, record));
      await writing;
      ran += 1;
      io.out(`[${doneKeys.size + ran}/${order.length}] ${trial.arm} ${trial.task.id}#${trial.trial}: ${record.loaded.length > 0 ? `loaded ${record.loaded.join(", ")}` : "loaded nothing"}${record.error ? ` (${record.error_class} error: ${record.error})` : ""}\n`);
    };
    await inParallel(todo.slice(0, limit), options.concurrency, runTrial);
    for (const [id, runtime] of runtimes) await keepPreloadLedger(runtime, id, outDir, canaryRows.get(id) ?? 0);
    const all = await readRecords(outDir);
    const counted = new Map(all.map((record) => [trialKey(record.arm, record.task, record.trial), record]));
    const complete = stranded.length === 0 && order.every((trial) => { const record = counted.get(trialKey(trial.arm, trial.task.id, trial.trial)); return record !== undefined && record.error_class !== "infrastructure"; });
    const redo = order.filter((trial) => counted.get(trialKey(trial.arm, trial.task.id, trial.trial))?.error_class === "infrastructure").length;
    if (complete) { manifest.finished_at = new Date().toISOString(); await writeManifest(outDir, manifest); }
    const latest = order.flatMap((trial) => { const record = counted.get(trialKey(trial.arm, trial.task.id, trial.trial)); return record === undefined ? [] : [record]; });
    io.out(`${summarize(latest, order.length)}\n${complete ? `Next: thehivecomb bench report ${quote(outDir)}\n` : redo > 0 ? `${redo} trial${redo === 1 ? "" : "s"} ended in an infrastructure error and the run is not finished. Run the same command with --retry-errors to redo them.\n` : `Stopped early. Run the same command again to continue where it stopped.\n`}`);
    return 0;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await cleanup();
  }
}

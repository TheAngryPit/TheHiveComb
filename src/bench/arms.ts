import { spawn, spawnSync, type ChildProcess, type SpawnSyncReturns } from "node:child_process";
import { promises as fs, statSync, type Stats } from "node:fs";
import path from "node:path";
import { hostHome } from "../home.js";
import { isolationProblem } from "./isolation.js";
import { installClaude } from "../gateway/install.js";
import { readRegistry } from "../gateway/registry.js";
import { writeHintConfig } from "../gateway/hint.js";
import { preloadConfigFile, preloadLedgerFile, writePreloadConfig } from "../gateway/preload.js";
import { installCodex } from "../gateway/install-codex.js";
import { commandLine } from "../gateway/serve-command.js";
import { defaultMcpName, pluginName } from "../gateway/router-skill.js";
import { hostEnv, type HostBins } from "./hosts.js";
import { isRecord, type ArmId, type HostId, type Suite } from "./types.js";
import { rankedHistoryRows, seedHistory } from "./usage-history.js";

export type Availability = { ok: true } | { ok: false; reason: string; install?: string };

export type ArmOptions = {
  cliPath: string;
  env: NodeJS.ProcessEnv;
  extraEnvNames: string[];
  codexAuthFile: string | null;
  executorApp: string;
  executorHome: string | null;
  typesafeKeyFile: string | null;
  typesafeBaseUrl: string | null;
};

export type ArmContext = { host: HostId; bins: HostBins; suite: Suite; armDir: string; options: ArmOptions };

/** What one arm leaves ready: the environment its host runs in, the folder that holds a fresh work folder for each trial, which MCP servers it registered, and how to shut down what it started. */
export type ArmRuntime = { env: Record<string, string>; workRoot: string; mcpServers: string[]; blockedMcpTools?: string[]; privateFiles?: string[]; preloadLedger?: string; listsSkills: boolean; stop: () => Promise<void> };

export type ArmAdapter = {
  id: ArmId;
  summary: string;
  availability: (host: HostId, bins: HostBins, options: ArmOptions, suite: Suite | null) => Availability;
  setup: (context: ArmContext) => Promise<ArmRuntime>;
};

export const skillrouterInstruction = "Before design, copy, SEO, accessibility, performance or motion work, call route_skill with the task. Pick the skill that best fits (not necessarily the first), load it with get_skill and follow it. If none fits, carry on without one.";

const hostBin = (context: ArmContext): string => {
  const bin = context.bins[context.host];
  if (!bin) throw new Error(`${context.host}_not_found`);
  return bin;
};

/** The folders one arm owns inside the run root: its host home, where its trials run, its skill copy and its gateway state. */
export const armAreas = { home: "home", work: "work", vault: "vault", gateway: "gateway" } as const;

/** What a Claude arm may not read: every folder another arm owns. The rules use Claude Code's absolute-path form, which also keeps Grep and Glob out. */
export const denyOtherArms = (otherArmDirs: string[]): string[] => otherArmDirs.flatMap((dir) => Object.values(armAreas).map((area) => `Read(/${path.join(dir, area)}/**)`));

/** Claude Code reads permissions.deny from the arm's user settings (the bench runs it with --setting-sources user). Codex has no per-path read rule on its command line, so its arms keep the read-only sandbox only. */
export async function writeArmSettings(host: HostId, armDir: string, deny: string[]): Promise<void> {
  if (host !== "claude") return;
  const file = path.join(armDir, armAreas.home, ".claude", "settings.json");
  const found: unknown = await fs.readFile(file, "utf8").then((text): unknown => JSON.parse(text), (): null => null);
  const settings = isRecord(found) ? found : {};
  const permissions = isRecord(settings.permissions) ? settings.permissions : {};
  const kept = Array.isArray(permissions.deny) ? permissions.deny.filter((rule): rule is string => typeof rule === "string") : [];
  await fs.writeFile(file, `${JSON.stringify({ ...settings, permissions: { ...permissions, deny: [...new Set([...kept, ...deny])] } }, null, 2)}\n`, { mode: 0o600 });
}

type Prepared = { home: string; configDir: string; workRoot: string; env: Record<string, string> };

async function prepare(context: ArmContext): Promise<Prepared> {
  const home = path.join(context.armDir, armAreas.home);
  const configDir = path.join(home, context.host === "claude" ? ".claude" : ".codex");
  const workRoot = path.join(context.armDir, armAreas.work);
  for (const dir of [workRoot, configDir, path.join(home, "tmp"), path.join(home, ".cache")]) await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const problem = await isolationProblem(workRoot);
  if (problem) throw new Error(problem);
  if (context.host === "codex" && context.options.codexAuthFile) {
    await fs.copyFile(context.options.codexAuthFile, path.join(configDir, "auth.json"));
    await fs.chmod(path.join(configDir, "auth.json"), 0o600);
  }
  return { home, configDir, workRoot, env: hostEnv(context.host, home, configDir, context.options.extraEnvNames, context.options.env) };
}

const copySkills = async (suite: Suite, root: string) => {
  await fs.mkdir(root, { recursive: true });
  for (const skill of suite.skills) await fs.cp(skill.dir, path.join(root, skill.name), { recursive: true });
};

const nothingToStop = async () => undefined;

async function setupNative(context: ArmContext, index: boolean): Promise<ArmRuntime> {
  const { configDir, workRoot, env } = await prepare(context);
  await copySkills(context.suite, path.join(configDir, "skills"));
  if (index) {
    const rows = context.suite.skills.map((skill) => `- ${skill.name}: ${skill.description}`);
    await fs.writeFile(path.join(configDir, context.host === "claude" ? "CLAUDE.md" : "AGENTS.md"), `# Skills\n\n${rows.join("\n")}\n`);
  }
  return { env, workRoot, mcpServers: [], listsSkills: true, stop: nothingToStop };
}

type Gateway = { child: ChildProcess; port: number; gatewayDir: string; vault: string };

async function startGateway(context: ArmContext, prepared: Prepared): Promise<Gateway> {
  const vault = path.join(context.armDir, armAreas.vault);
  await copySkills(context.suite, vault);
  const gatewayDir = path.join(context.armDir, armAreas.gateway);
  await fs.mkdir(gatewayDir, { recursive: true, mode: 0o700 });
  const child = spawn(process.execPath, [context.options.cliPath, "v2", "gateway", "serve", "--gateway-dir", gatewayDir, "--port", "0", "--json"], {
    env: { PATH: prepared.env.PATH ?? "", HOME: prepared.home }, stdio: ["ignore", "pipe", "pipe"],
  });
  const line = await new Promise<string>((resolve, reject) => {
    let buffered = "";
    const timer = setTimeout(() => reject(new Error("gateway_start_timeout")), 30_000);
    child.stdout?.on("data", (chunk: Buffer) => { buffered += chunk.toString(); const end = buffered.indexOf("\n"); if (end >= 0) { clearTimeout(timer); resolve(buffered.slice(0, end)); } });
    child.once("exit", () => { clearTimeout(timer); reject(new Error(`gateway_exited_early: ${buffered.slice(0, 200)}`)); });
  }).catch((error: unknown) => { child.kill(); throw error; });
  const row: unknown = JSON.parse(line);
  if (!isRecord(row) || typeof row.port !== "number") { child.kill(); throw new Error("gateway_did_not_report_a_port"); }
  return { child, port: row.port, gatewayDir, vault };
}

async function setupComb(context: ArmContext, hook: boolean, configure?: (gateway: Gateway) => Promise<string[]>, afterInstall?: (gateway: Gateway) => Promise<void>): Promise<ArmRuntime> {
  const prepared = await prepare(context);
  const bin = hostBin(context);
  const gateway = await startGateway(context, prepared);
  const stop = async () => { gateway.child.kill(); };
  let privateFiles: string[] = [];
  try {
    if (configure) privateFiles = await configure(gateway);
    const serveCommand = commandLine([process.execPath, context.options.cliPath, "v2", "gateway", "serve", "--gateway-dir", gateway.gatewayDir, "--port", String(gateway.port), "--json"]);
    const shared = { gatewayDir: gateway.gatewayDir, vaultRoot: gateway.vault, port: gateway.port, serveCommand, hostEnv: prepared.env };
    const result = context.host === "claude"
      ? await installClaude({ ...shared, claudeConfigDir: prepared.configDir, claudeBin: bin }, true)
      : await installCodex({ ...shared, codexHome: prepared.configDir, codexBin: bin }, true);
    if (result.status !== "ok") throw new Error(`install_${result.status}_${result.reason}`);
    if (afterInstall) await afterInstall(gateway);
    if (!hook) {
      if (context.host === "claude") await fs.rm(path.join(prepared.configDir, "skills", pluginName, "hooks"), { recursive: true, force: true });
      else await fs.rm(path.join(prepared.configDir, "hooks.json"), { force: true });
    }
  } catch (error) {
    await stop();
    throw error;
  }
  return { env: prepared.env, workRoot: prepared.workRoot, mcpServers: [defaultMcpName], privateFiles, listsSkills: false, stop };
}

const hintKeyName = "typesafe.key";
const maxHintKeyBytes = 4096;
const jevModel = "jev-latest";

async function copyKey(context: ArmContext, gateway: Gateway): Promise<string> {
  const source = context.options.typesafeKeyFile;
  if (source === null) throw new Error("typesafe_key_file_missing");
  const copy = path.join(gateway.gatewayDir, hintKeyName);
  await fs.writeFile(copy, await fs.readFile(source), { mode: 0o600, flag: "wx" });
  return copy;
}

const baseUrlOf = (context: ArmContext) => (context.options.typesafeBaseUrl === null ? {} : { baseUrl: context.options.typesafeBaseUrl });

async function configureJev(context: ArmContext, gateway: Gateway): Promise<string[]> {
  const copy = await copyKey(context, gateway);
  await writeHintConfig(gateway.gatewayDir, { model: jevModel, keyFile: copy, ...baseUrlOf(context) });
  return [copy];
}

async function configurePreload(context: ArmContext, gateway: Gateway): Promise<string[]> {
  const copy = await copyKey(context, gateway);
  await writePreloadConfig(gateway.gatewayDir, { model: jevModel, keyFile: copy, ...baseUrlOf(context) });
  return [copy, path.join(gateway.gatewayDir, preloadConfigFile), path.join(gateway.gatewayDir, preloadLedgerFile)];
}

async function seedRankedHistory(context: ArmContext, gateway: Gateway): Promise<void> {
  const enrolled = await readRegistry(gateway.gatewayDir);
  const own = enrolled[0];
  if (own === undefined || enrolled.length !== 1) throw new Error(`ranked_history_needs_one_harness_found_${enrolled.length}`);
  await seedHistory(gateway.gatewayDir, rankedHistoryRows(context.suite), { host: own.host, id: own.id });
}

const combHookAvailability = (host: HostId): Availability => host === "codex"
  ? { ok: false, reason: "Codex runs a prompt hook only after you review and trust it in Codex /hooks, and the bench cannot do that for you. Run comb-hook on Claude Code, or trust the hook by hand in a Codex session that uses the same CODEX_HOME." }
  : { ok: true };

const keyedAvailability = (arm: ArmId) => (host: HostId, _bins: HostBins, options: ArmOptions): Availability => {
  const hook = combHookAvailability(host);
  if (!hook.ok) return hook;
  const file = options.typesafeKeyFile;
  if (file === null) return { ok: false, reason: `${arm} needs --typesafe-key-file <path>: a file that holds your TypeSafe API key on one line. The bench copies it into the arm's own folder with mode 0600 and never prints it.` };
  const found = ((): Stats | null => { try { return statSync(file); } catch { return null; } })();
  if (found === null || !found.isFile()) return { ok: false, reason: `the TypeSafe key file ${file} does not exist or is not a regular file` };
  if (found.size > maxHintKeyBytes) return { ok: false, reason: `the TypeSafe key file ${file} is larger than ${maxHintKeyBytes} bytes, so it is not a key file` };
  return { ok: true };
};

function rankedAvailability(host: HostId, _bins: HostBins, _options: ArmOptions, suite: Suite | null): Availability {
  const hook = combHookAvailability(host);
  if (!hook.ok) return hook;
  if (suite === null) return { ok: false, reason: "the bench suite could not be read, so the history comb-ranked seeds from its dev tasks cannot be made" };
  if (!suite.tasks.some((task) => task.split === "dev" && task.target !== null)) return { ok: false, reason: "comb-ranked seeds its usage history from the suite's dev tasks, and this suite has no dev task with a target" };
  return { ok: true };
}

async function registerStdio(context: ArmContext, prepared: Prepared, name: string, command: string, args: string[], env: Record<string, string>): Promise<void> {
  if (context.host === "claude") {
    const flags = Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
    const run = spawnSync(hostBin(context), ["mcp", "add", "--scope", "user", name, ...flags, "--", command, ...args], { encoding: "utf8", env: prepared.env, timeout: 60_000 });
    if (run.status !== 0) throw new Error(`mcp_add_failed: ${(run.stderr ?? "").trim().slice(0, 200)}`);
    return;
  }
  const table = [
    `[mcp_servers.${name}]`, `command = ${JSON.stringify(command)}`, `args = [${args.map((arg) => JSON.stringify(arg)).join(", ")}]`,
    `env = { ${Object.entries(env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(", ")} }`, "",
  ].join("\n");
  await fs.appendFile(path.join(prepared.configDir, "config.toml"), table, { mode: 0o600 });
}

const instructionFile = (context: ArmContext, prepared: Prepared) => path.join(prepared.configDir, context.host === "claude" ? "CLAUDE.md" : "AGENTS.md");

async function setupSkillrouter(context: ArmContext): Promise<ArmRuntime> {
  const prepared = await prepare(context);
  const bin = context.bins.skillrouter;
  if (!bin) throw new Error("skill_router_not_found");
  const vault = path.join(context.armDir, armAreas.vault);
  await copySkills(context.suite, vault);
  await registerStdio(context, prepared, "skill-router", bin, ["mcp", "--skills", vault, "--no-pack", "--no-discover"], { HOME: prepared.home, XDG_CACHE_HOME: path.join(prepared.home, ".cache") });
  await fs.writeFile(instructionFile(context, prepared), `${skillrouterInstruction}\n`);
  return { env: prepared.env, workRoot: prepared.workRoot, mcpServers: ["skill-router"], listsSkills: false, stop: nothingToStop };
}

const executorInstall = "npm i -g executor@beta";
const executorTools = ["call", "execute", "resume"];
const nameListLimit = 10;

// External constraint: Executor keeps its sign-in and its downloaded runtime under the real HOME, so its server and its probes run there; the host itself stays in the arm's own home.
function executorProcessEnv(options: ArmOptions): Record<string, string> {
  const env: Record<string, string> = { HOME: options.executorHome ?? hostHome(), PATH: options.env.PATH ?? "/usr/bin:/bin" };
  for (const name of Object.keys(options.env)) {
    const value = options.env[name];
    if (value !== undefined && value !== "" && (name.startsWith("EXECUTOR_") || name === "TMPDIR" || options.extraEnvNames.includes(name))) env[name] = value;
  }
  return env;
}

function executorFailure(run: SpawnSyncReturns<string>): { code: string | null; message: string } {
  if (run.error) return { code: null, message: run.error.message };
  const parsed = ((): unknown => { try { return JSON.parse(run.stdout ?? ""); } catch { return null; } })();
  const error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : null;
  const message = error && typeof error.message === "string" ? error.message : (run.stderr ?? "").trim().split("\n")[0] ?? "";
  return { code: error && typeof error.code === "string" ? error.code : null, message: message.replace(/\s+/g, " ").trim() || `exit ${String(run.status)}` };
}

const nameList = (names: string[]): string => {
  const sorted = [...names].sort();
  return sorted.length <= nameListLimit ? sorted.join(", ") : `${sorted.slice(0, nameListLimit).join(", ")} and ${sorted.length - nameListLimit} more`;
};

function executorAvailability(host: HostId, bins: HostBins, options: ArmOptions, suite: Suite | null): Availability {
  if (host !== "claude") return { ok: false, reason: "Executor runs on Claude Code only: Codex cannot keep Executor's call, execute and resume tools off, so a Codex turn could do more than load a skill" };
  const bin = bins.executor;
  if (!bin) return { ok: false, reason: "executor is not installed", install: executorInstall };
  const env = executorProcessEnv(options);
  const whoami = spawnSync(bin, ["whoami"], { encoding: "utf8", env, timeout: 60_000 });
  if (whoami.error || whoami.status !== 0) {
    const failure = executorFailure(whoami);
    return failure.code === "NotSignedIn"
      ? { ok: false, reason: `executor is not signed in: ${failure.message}`, install: "executor login" }
      : { ok: false, reason: `executor whoami failed: ${failure.message}` };
  }
  const slug = options.executorApp;
  const listed = spawnSync(bin, ["skills", "--app", slug], { encoding: "utf8", env, timeout: 60_000 });
  if (listed.error || listed.status !== 0) return { ok: false, reason: `could not list the skills of the Executor app ${slug}: ${executorFailure(listed).message}` };
  const body: unknown = ((): unknown => { try { return JSON.parse(listed.stdout); } catch { return null; } })();
  const rows = isRecord(body) && Array.isArray(body.skills) ? body.skills : null;
  if (rows === null) return { ok: false, reason: `could not read the skills of the Executor app ${slug}: executor skills did not print a skills list` };
  if (suite === null) return { ok: false, reason: "the bench suite could not be read, so the fairness check against Executor cannot run" };
  const served = new Set(rows.filter(isRecord).flatMap((row) => (typeof row.name === "string" ? [row.name] : [])));
  const wanted = new Set(suite.skills.map((skill) => skill.name));
  const missing = [...wanted].filter((name) => !served.has(name));
  const extra = [...served].filter((name) => !wanted.has(name));
  if (missing.length === 0 && extra.length === 0) return visibleBeyondSuite(bin, env, slug);
  const parts = [`Executor app ${slug} does not serve the bench suite's skills.`];
  if (missing.length > 0) parts.push(`Missing from Executor (${missing.length}): ${nameList(missing)}.`);
  if (extra.length > 0) parts.push(`Extra in Executor (${extra.length}): ${nameList(extra)}.`);
  parts.push("The bench never deploys or changes anything on executor.sh: serve exactly the suite in that app, or name another app with --executor-app.");
  return { ok: false, reason: parts.join(" ") };
}

const executorBuiltInApp = "executor";

function visibleBeyondSuite(bin: string, env: Record<string, string>, slug: string): Availability {
  const listed = spawnSync(bin, ["skills"], { encoding: "utf8", env, timeout: 60_000 });
  if (listed.error || listed.status !== 0) return { ok: false, reason: `could not list every skill this Executor sign-in shows: ${executorFailure(listed).message}` };
  const body: unknown = ((): unknown => { try { return JSON.parse(listed.stdout); } catch { return null; } })();
  const rows = isRecord(body) && Array.isArray(body.skills) ? body.skills.filter(isRecord) : null;
  if (rows === null) return { ok: false, reason: "could not read every skill this Executor sign-in shows: executor skills did not print a skills list" };
  const perApp = new Map<string, number>();
  for (const row of rows) {
    const app = isRecord(row.app) && typeof row.app.slug === "string" ? row.app.slug : "(unknown app)";
    if (app !== slug && app !== executorBuiltInApp) perApp.set(app, (perApp.get(app) ?? 0) + 1);
  }
  if (perApp.size === 0) return { ok: true };
  const total = [...perApp.values()].reduce((sum, count) => sum + count, 0);
  const apps = [...perApp.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([app, count]) => `${app} (${count})`).join(", ");
  return { ok: false, reason: `This Executor sign-in shows the model ${total} skills from other apps: ${apps}. The other arms see only the suite, so Executor would not be compared fairly. Sign in to an organization that holds only the bench app and point the bench at that sign-in with --executor-home <dir>.` };
}

async function setupExecutor(context: ArmContext): Promise<ArmRuntime> {
  const prepared = await prepare(context);
  const bin = context.bins.executor;
  if (!bin) throw new Error("executor_not_found");
  await registerStdio(context, prepared, "executor", bin, ["mcp"], executorProcessEnv(context.options));
  return { env: prepared.env, workRoot: prepared.workRoot, mcpServers: ["executor"], blockedMcpTools: executorTools.map((tool) => `mcp__executor__${tool}`), listsSkills: false, stop: nothingToStop };
}

const always = (): Availability => ({ ok: true });

export const adapters: ArmAdapter[] = [
  { id: "native", summary: "skills copied into the host's own skills folder", availability: always, setup: (context) => setupNative(context, false) },
  { id: "native-index", summary: "native, plus an index file listing every skill's name and description", availability: always, setup: (context) => setupNative(context, true) },
  { id: "comb", summary: "TheHiveComb gateway over MCP with the router skill, no prompt hook", availability: always, setup: (context) => setupComb(context, false) },
  {
    id: "comb-hook", summary: "comb plus the prompt hook TheHiveComb installs by default",
    availability: combHookAvailability,
    setup: (context) => setupComb(context, true),
  },
  {
    id: "comb-jev", summary: "comb-hook with the gateway hint answered by TypeSafe Jev (needs --typesafe-key-file)",
    availability: keyedAvailability("comb-jev"),
    setup: (context) => setupComb(context, true, (gateway) => configureJev(context, gateway)),
  },
  {
    id: "comb-preload", summary: "comb-hook, and when a Jev-only router is confident the hook also hands the agent that skill's SKILL.md (needs --typesafe-key-file)",
    availability: keyedAvailability("comb-preload"),
    setup: async (context) => ({
      ...await setupComb(context, true, (gateway) => configurePreload(context, gateway)),
      preloadLedger: path.join(context.armDir, armAreas.gateway, preloadLedgerFile),
    }),
  },
  {
    id: "comb-ranked", summary: "comb-hook with a usage history seeded from the dev split, so the gateway's use ranking has something to act on",
    availability: rankedAvailability,
    setup: (context) => setupComb(context, true, undefined, (gateway) => seedRankedHistory(context, gateway)),
  },
  {
    id: "executor", summary: "Executor over MCP through its skills tool, with Executor's own server instructions",
    availability: executorAvailability,
    setup: setupExecutor,
  },
  {
    id: "skillrouter", summary: "SkillRouter (@originkit/skillrouter) over stdio with the vendor's own instruction line",
    availability: (_host, bins) => bins.skillrouter ? { ok: true } : { ok: false, reason: "skill-router is not installed", install: "npm i -g @originkit/skillrouter" },
    setup: setupSkillrouter,
  },
];

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isolationProblem } from "./isolation.js";
import { installClaude } from "../gateway/install.js";
import { installCodex } from "../gateway/install-codex.js";
import { commandLine } from "../gateway/serve-command.js";
import { defaultMcpName, pluginName } from "../gateway/router-skill.js";
import { hostEnv, type HostBins } from "./hosts.js";
import { isRecord, type ArmId, type HostId, type Suite } from "./types.js";

export type Availability = { ok: true } | { ok: false; reason: string; install?: string };

export type ArmOptions = {
  cliPath: string;
  env: NodeJS.ProcessEnv;
  extraEnvNames: string[];
  codexAuthFile: string | null;
  executorApp: string | null;
  executorHost: string | null;
};

export type ArmContext = { host: HostId; bins: HostBins; suite: Suite; armDir: string; workRoot: string; options: ArmOptions };

/** What one arm leaves ready: the environment its host runs in, where it runs, which MCP servers it registered, and how to shut down what it started. */
export type ArmRuntime = { env: Record<string, string>; workDir: string; mcpServers: string[]; stop: () => Promise<void> };

export type ArmAdapter = {
  id: ArmId;
  summary: string;
  availability: (host: HostId, bins: HostBins, options: ArmOptions) => Availability;
  setup: (context: ArmContext) => Promise<ArmRuntime>;
};

export const skillrouterInstruction = "Before design, copy, SEO, accessibility, performance or motion work, call route_skill with the task. Pick the skill that best fits (not necessarily the first), load it with get_skill and follow it. If none fits, carry on without one.";

const hostBin = (context: ArmContext): string => {
  const bin = context.bins[context.host];
  if (!bin) throw new Error(`${context.host}_not_found`);
  return bin;
};

type Prepared = { home: string; configDir: string; workDir: string; env: Record<string, string> };

async function prepare(context: ArmContext): Promise<Prepared> {
  const home = path.join(context.armDir, "home");
  const configDir = path.join(home, context.host === "claude" ? ".claude" : ".codex");
  const workDir = await fs.mkdtemp(path.join(context.workRoot, `${context.host}-`));
  const problem = await isolationProblem(workDir);
  if (problem) throw new Error(problem);
  for (const dir of [configDir, path.join(home, "tmp"), path.join(home, ".cache")]) await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  if (context.host === "codex" && context.options.codexAuthFile) {
    await fs.copyFile(context.options.codexAuthFile, path.join(configDir, "auth.json"));
    await fs.chmod(path.join(configDir, "auth.json"), 0o600);
  }
  return { home, configDir, workDir, env: hostEnv(context.host, home, configDir, context.options.extraEnvNames, context.options.env) };
}

const copySkills = async (suite: Suite, root: string) => {
  await fs.mkdir(root, { recursive: true });
  for (const skill of suite.skills) await fs.cp(skill.dir, path.join(root, skill.name), { recursive: true });
};

const nothingToStop = async () => undefined;

async function setupNative(context: ArmContext, index: boolean): Promise<ArmRuntime> {
  const { configDir, workDir, env } = await prepare(context);
  await copySkills(context.suite, path.join(configDir, "skills"));
  if (index) {
    const rows = context.suite.skills.map((skill) => `- ${skill.name}: ${skill.description}`);
    await fs.writeFile(path.join(configDir, context.host === "claude" ? "CLAUDE.md" : "AGENTS.md"), `# Skills\n\n${rows.join("\n")}\n`);
  }
  return { env, workDir, mcpServers: [], stop: nothingToStop };
}

type Gateway = { child: ChildProcess; port: number; gatewayDir: string; vault: string };

async function startGateway(context: ArmContext, prepared: Prepared): Promise<Gateway> {
  const vault = path.join(context.armDir, "vault");
  await copySkills(context.suite, vault);
  const gatewayDir = path.join(context.armDir, "gateway");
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

async function setupComb(context: ArmContext, hook: boolean): Promise<ArmRuntime> {
  const prepared = await prepare(context);
  const bin = hostBin(context);
  const gateway = await startGateway(context, prepared);
  const stop = async () => { gateway.child.kill(); };
  try {
    const serveCommand = commandLine([process.execPath, context.options.cliPath, "v2", "gateway", "serve", "--gateway-dir", gateway.gatewayDir, "--port", String(gateway.port), "--json"]);
    const shared = { gatewayDir: gateway.gatewayDir, vaultRoot: gateway.vault, port: gateway.port, serveCommand, hostEnv: prepared.env };
    const result = context.host === "claude"
      ? await installClaude({ ...shared, claudeConfigDir: prepared.configDir, claudeBin: bin }, true)
      : await installCodex({ ...shared, codexHome: prepared.configDir, codexBin: bin }, true);
    if (result.status !== "ok") throw new Error(`install_${result.status}_${result.reason}`);
    if (!hook) {
      if (context.host === "claude") await fs.rm(path.join(prepared.configDir, "skills", pluginName, "hooks"), { recursive: true, force: true });
      else await fs.rm(path.join(prepared.configDir, "hooks.json"), { force: true });
    }
  } catch (error) {
    await stop();
    throw error;
  }
  return { env: prepared.env, workDir: prepared.workDir, mcpServers: [defaultMcpName], stop };
}

async function registerStdio(context: ArmContext, prepared: Prepared, name: string, command: string, args: string[], env: Record<string, string>): Promise<void> {
  if (context.host === "claude") {
    const flags = Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
    const run = spawnSync(hostBin(context), ["mcp", "add", "--scope", "user", ...flags, name, "--", command, ...args], { encoding: "utf8", env: prepared.env, timeout: 60_000 });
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
  const vault = path.join(context.armDir, "vault");
  await copySkills(context.suite, vault);
  await registerStdio(context, prepared, "skill-router", bin, ["mcp", "--skills", vault, "--no-pack", "--no-discover"], { HOME: prepared.home, XDG_CACHE_HOME: path.join(prepared.home, ".cache") });
  await fs.writeFile(instructionFile(context, prepared), `${skillrouterInstruction}\n`);
  return { env: prepared.env, workDir: prepared.workDir, mcpServers: ["skill-router"], stop: nothingToStop };
}

async function setupExecutor(context: ArmContext): Promise<ArmRuntime> {
  const prepared = await prepare(context);
  const bin = context.bins.executor;
  const { executorApp, executorHost } = context.options;
  if (!bin || !executorApp || !executorHost) throw new Error("executor_not_configured");
  await registerStdio(context, prepared, "executor", bin, ["mcp", "--host", executorHost], { HOME: prepared.home, EXECUTOR_HOST: executorHost });
  return { env: prepared.env, workDir: prepared.workDir, mcpServers: ["executor"], stop: nothingToStop };
}

const always = (): Availability => ({ ok: true });

export const adapters: ArmAdapter[] = [
  { id: "native", summary: "skills copied into the host's own skills folder", availability: always, setup: (context) => setupNative(context, false) },
  { id: "native-index", summary: "native, plus an index file listing every skill's name and description", availability: always, setup: (context) => setupNative(context, true) },
  { id: "comb", summary: "TheHiveComb gateway over MCP with the router skill, no prompt hook", availability: always, setup: (context) => setupComb(context, false) },
  {
    id: "comb-hook", summary: "comb plus the prompt hook TheHiveComb installs by default",
    availability: (host) => host === "codex"
      ? { ok: false, reason: "Codex runs a prompt hook only after you review and trust it in Codex /hooks, and the bench cannot do that for you. Run comb-hook on Claude Code, or trust the hook by hand in a Codex session that uses the same CODEX_HOME." }
      : { ok: true },
    setup: (context) => setupComb(context, true),
  },
  {
    id: "executor", summary: "Executor over MCP, serving the suite through an Executor app",
    availability: (_host, bins, options) => {
      if (!bins.executor) return { ok: false, reason: "executor is not installed", install: "install Executor with its own installer (npm package `executor`), then run doctor again" };
      if (!options.executorApp || !options.executorHost) return { ok: false, reason: "Executor serves skills that an Executor app ships, and the bench does not publish apps to your Executor or touch its background service. Publish the suite skills as an app yourself, then pass --executor-app <slug> and --executor-host <origin>." };
      return { ok: true };
    },
    setup: setupExecutor,
  },
  {
    id: "skillrouter", summary: "SkillRouter (@originkit/skillrouter) over stdio with the vendor's own instruction line",
    availability: (_host, bins) => bins.skillrouter ? { ok: true } : { ok: false, reason: "skill-router is not installed", install: "npm i -g @originkit/skillrouter" },
    setup: setupSkillrouter,
  },
];

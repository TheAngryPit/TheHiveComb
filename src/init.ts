import { spawn } from "node:child_process";
import { constants, promises as fs } from "node:fs";
import net from "node:net";
import path from "node:path";
import { defaultLabel, defaultLaunchAgentsDir, enableAutostart, type AutostartResult } from "./gateway/autostart.js";
import type { TargetOptions } from "./gateway/cli.js";
import { interactiveSearchDirs, resolveHostBinary } from "./gateway/host-binary.js";
import { claudeRegistrationProblem, installClaude, planClaudeInstall } from "./gateway/install.js";
import { codexRegistrationProblem, installCodex, planCodexInstall } from "./gateway/install-codex.js";
import { enrollHarness, findHarness, hashToken, prepareGatewayDir, readRegistry, revokeHarness } from "./gateway/registry.js";
import { commandLine, serveArgs } from "./gateway/serve-command.js";
import { backgroundPidFile } from "./gateway/stop.js";
import { hostHome } from "./home.js";
import { defaultMcpName } from "./gateway/router-skill.js";

const schema = "thehivecomb.init.v1";
const connectable = ["claude", "codex"] as const;
const reportOnly = ["openclaw", "hermes"] as const;
type Connectable = (typeof connectable)[number];
const hostNames: Record<string, string> = { claude: "Claude Code", codex: "Codex", openclaw: "OpenClaw", hermes: "Hermes" };
const sampleSkills = [
  { folder: "meeting-checklist", description: "Turn meeting notes into a checklist of action items with owners.", body: "List each action as a checkbox, with its owner if known. Do not invent owners." },
  { folder: "unit-converter", description: "Convert measurements between metric and US units.", body: "Show the converted value and its unit." },
];

type Options = {
  json: boolean; dryRun: boolean; gatewayDir: string; port: number; label: string; launchAgentsDir: string; vaultRoot: string | null;
  hosts: Connectable[]; claudeBin: string | null; claudeConfigDir: string | null; codexBin: string | null; codexHome: string | null;
};
type Vault = { root: string; created: boolean; source: "flag" | "registry" | "sample"; plan?: string };
type PreparedVault = Vault & { skill: string };
type Gateway = { mode: "already_running" | "unverified" | "autostart" | "background" | "would_start" | "failed"; url: string; pid?: number; note?: string; autostart?: Record<string, unknown> };
type Host = { status: "connected" | "already_connected" | "would_connect" | "not_found" | "failed" | "unverified" | "found_not_changed"; reason?: string; next?: string; bin?: string };
type Check =
  | { status: "ok"; query: string; loaded: string }
  | { status: "failed"; query: string; reason: string }
  | { status: "skipped"; query: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function parse(argv: string[]): Options | string {
  const values = new Map<string, string>();
  const booleans = new Set<string>();
  const valueFlags = ["--gateway-dir", "--port", "--label", "--launch-agents-dir", "--vault-root", "--hosts", "--claude-bin", "--claude-config-dir", "--codex-bin", "--codex-home"];
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (flag === "--json" || flag === "--dry-run") { booleans.add(flag); continue; }
    if (!valueFlags.includes(flag)) return `Unknown init option: ${flag}`;
    const value = argv[++i];
    if (!value || value.startsWith("--")) return `${flag} needs a value`;
    values.set(flag, value);
  }
  const port = Number(values.get("--port") ?? 4791);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "--port must be a number from 1 to 65535";
  const hostList = (values.get("--hosts") ?? connectable.join(",")).split(",").map((name) => name.trim()).filter(Boolean);
  const hosts = hostList.filter((name): name is Connectable => connectable.some((known) => known === name));
  if (hosts.length !== hostList.filter((name) => name !== "none").length) return "--hosts takes claude, codex, both separated by a comma, or none";
  const absolute = (flag: string) => (values.has(flag) ? path.resolve(values.get(flag)!) : null);
  return {
    json: booleans.has("--json"), dryRun: booleans.has("--dry-run"),
    gatewayDir: absolute("--gateway-dir") ?? path.join(hostHome(), ".theangryskills", "gateway"),
    port, label: values.get("--label") ?? defaultLabel,
    launchAgentsDir: absolute("--launch-agents-dir") ?? defaultLaunchAgentsDir(),
    vaultRoot: absolute("--vault-root"), hosts,
    claudeBin: absolute("--claude-bin"), claudeConfigDir: absolute("--claude-config-dir"), codexBin: absolute("--codex-bin"), codexHome: absolute("--codex-home"),
  };
}

const isDir = (dir: string) => fs.stat(dir).then((stat) => stat.isDirectory(), () => false);

function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (value: boolean) => { socket.destroy(); resolve(value); };
    socket.setTimeout(500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function waitForPort(port: number): Promise<boolean> {
  for (let i = 0; i < 50; i += 1) {
    if (await answers(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

async function chooseVault(options: Options): Promise<Vault> {
  if (options.vaultRoot) return { root: options.vaultRoot, created: false, source: "flag" };
  for (const entry of await readRegistry(options.gatewayDir).catch(() => [])) {
    if (await isDir(entry.vault_root)) return { root: entry.vault_root, created: false, source: "registry" };
  }
  const root = path.join(path.dirname(options.gatewayDir), "sample-vault");
  if (await isDir(root)) return { root, created: false, source: "sample" };
  if (options.dryRun) return { root, created: false, source: "sample", plan: `would create a sample vault with ${sampleSkills.length} skills at ${root}` };
  for (const skill of sampleSkills) {
    await fs.mkdir(path.join(root, skill.folder), { recursive: true });
    await fs.writeFile(path.join(root, skill.folder, "SKILL.md"), `---\nname: ${skill.folder}\ndescription: ${skill.description}\n---\n${skill.body}\n`, { flag: "wx" }).catch(() => undefined);
  }
  return { root, created: true, source: "sample" };
}

async function startGateway(options: Options): Promise<Gateway> {
  const url = `http://127.0.0.1:${options.port}/mcp`;
  const serve = commandLine(await serveArgs(options.gatewayDir, options.port));
  if (await answers(options.port)) return { mode: options.dryRun ? "unverified" : "already_running", url };
  if (options.dryRun) return { mode: "would_start", url, note: `would start the gateway at login with launchd, or else in the background with: ${serve}` };
  const autostart: AutostartResult = await enableAutostart({ gatewayDir: options.gatewayDir, port: options.port, label: options.label, launchAgentsDir: options.launchAgentsDir, cliPath: path.resolve(process.argv[1] ?? "") }, true);
  if (autostart.status === "ok") return { mode: "autostart", url, note: "starts again at every login" };
  if (autostart.reason === "port_in_use") return { mode: "failed", url, note: `port ${options.port} is taken by another program: pick another with --port`, autostart };
  const dir = await prepareGatewayDir(options.gatewayDir);
  const log = await fs.open(path.join(dir, "gateway.log"), "a", 0o600);
  const [node, ...args] = await serveArgs(options.gatewayDir, options.port);
  const child = spawn(node!, args, { detached: true, stdio: ["ignore", log.fd, log.fd] });
  child.unref();
  await log.close();
  if (child.pid) await fs.writeFile(path.join(dir, backgroundPidFile), `${child.pid}\n`, { mode: 0o600 });
  if (!(await waitForPort(options.port))) return { mode: "failed", url, note: `the gateway did not start; see ${path.join(dir, "gateway.log")}`, autostart };
  return {
    mode: "background", url, ...(child.pid ? { pid: child.pid } : {}), autostart,
    note: `launchd did not take it (${autostart.reason}), so it runs in the background until logout or restart. To start it again: ${serve}`,
  };
}

type ConnectionPlan = Awaited<ReturnType<typeof planClaudeInstall | typeof planCodexInstall>>;

async function readLocalFile(file: string, privateToken: boolean): Promise<string | null> {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (!handle) return null;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.uid !== process.getuid?.()) return null;
    if (privateToken && ((stat.mode & 0o077) !== 0 || stat.size > 66)) return null;
    return await handle.readFile("utf8");
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

async function claudeConfiguration(home: string | null, url: string, token: string): Promise<string | null> {
  const raw = await readLocalFile(path.join(home ?? hostHome(), ".claude.json"), false);
  if (raw === null) return "host_registration_missing";
  let config: unknown;
  try { config = JSON.parse(raw); } catch { return "claude_config_invalid"; }
  if (!isRecord(config) || !isRecord(config.mcpServers)) return "claude_config_invalid";
  const server = config.mcpServers[defaultMcpName];
  if (!isRecord(server)) return "host_registration_missing";
  if (server.type !== "http" || server.url !== url || !isRecord(server.headers)) return "host_registration_changed";
  const authorization = server.headers.Authorization ?? server.headers.authorization;
  return authorization === `Bearer ${token}` ? null : "host_token_changed";
}

function hostCommands(target: Connectable, bin: string, options: Options, vault: Vault, home: string | null) {
  const homeArg = target === "claude" ? "--claude-config-dir" : "--codex-home";
  const env = target === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
  const prefix = [...(home === null && process.env[env] ? ["env", "-u", env] : []), "thehivecomb"];
  const flags = ["--gateway-dir", options.gatewayDir, `--${target}-bin`, bin, ...(home ? [homeArg, home] : []), "--json"];
  const uninstall = commandLine([...prefix, "v2", "gateway", "uninstall", "--target", target, ...flags]);
  const retry = commandLine([...prefix, "init", "--hosts", target, "--vault-root", vault.root, "--port", String(options.port),
    "--label", options.label, "--launch-agents-dir", options.launchAgentsDir, ...flags]);
  return { uninstall, retry };
}

async function verifyInstalled(plan: ConnectionPlan, options: Options, vault: PreparedVault, bin: string): Promise<Host> {
  const receipt = plan.existing;
  if (!receipt || receipt === "invalid" || receipt.state !== "installed" || receipt.mcp_name !== defaultMcpName) {
    return { status: "failed", reason: "receipt_invalid", bin };
  }
  const target = receipt.target;
  const home = receipt.target === "claude" ? receipt.claude_config_dir : receipt.codex_home;
  const { uninstall, retry } = hostCommands(target, bin, options, vault, home);
  const fail = (reason: string, next = `${uninstall} && ${retry}`): Host => ({ status: "failed", reason, bin, next });
  if (home !== plan.effective) {
    const existing = home ?? path.join(hostHome(), target === "claude" ? ".claude" : ".codex");
    return fail(`${target}_home_mismatch`, `The existing ${hostNames[target]} install uses ${existing}. To check it, run: ${retry}`);
  }
  if (receipt.url !== plan.url) return fail("gateway_port_mismatch");
  const file = path.join(options.gatewayDir, "installs", `${target}.token`);
  const token = (await readLocalFile(file, true))?.trim();
  if (!token || !/^[0-9a-f]{64}$/.test(token) || hashToken(token) !== receipt.token_sha256) return fail("host_token_missing_or_changed");
  const entry = await findHarness(options.gatewayDir, token).catch(() => null);
  if (!entry || entry.id !== receipt.harness_id || entry.host !== target) return fail("gateway_registration_missing");
  if (entry.vault_root !== plan.vaultReal) return fail("connected_to_another_vault", `${hostNames[target]} still reads ${entry.vault_root}. To switch it: ${uninstall} && ${retry}`);
  const problem = receipt.target === "claude"
    ? await claudeConfiguration(home, plan.url, token) ?? (options.dryRun ? null : claudeRegistrationProblem(bin, receipt))
    : await codexRegistrationProblem(bin, receipt, options.dryRun);
  if (problem) return fail(problem);
  if (options.dryRun) return { status: "unverified", reason: "host_configuration_unverified", bin, next: `To check the connection, run: ${retry}` };
  const proof = await checkSkill(options.port, vault, token);
  return proof.status === "ok" ? { status: "already_connected", bin } : fail(proof.status === "failed" ? proof.reason : "load_failed");
}

async function connect(target: Connectable, options: Options, vault: PreparedVault, gatewayUnverified: boolean): Promise<Host> {
  const bin = target === "claude" ? options.claudeBin ?? await resolveHostBinary("claude", interactiveSearchDirs()) : options.codexBin ?? await resolveHostBinary("codex", interactiveSearchDirs());
  if (!bin) return { status: "not_found", next: `install ${hostNames[target]} and run init again` };
  const install: TargetOptions = {
    gatewayDir: options.gatewayDir, vaultRoot: vault.root, port: options.port, remote: null,
    claudeConfigDir: options.claudeConfigDir, claudeBin: target === "claude" ? bin : null, codexHome: options.codexHome, codexBin: target === "codex" ? bin : null,
    openclawState: null, openclawBin: null, hermesHome: null, hermesBin: null,
    serveCommand: commandLine(await serveArgs(options.gatewayDir, options.port)),
  };
  const plan = target === "claude" ? await planClaudeInstall(install) : await planCodexInstall(install, "files");
  if (plan.state === "already_installed") return verifyInstalled(plan, options, vault, bin);
  const { uninstall, retry } = hostCommands(target, bin, options, vault, plan.effective);
  if (plan.state !== "ready") {
    const next = plan.state === "incomplete_install" ? `${uninstall} && ${retry}` : `Review ${hostNames[target]} settings before retrying: ${retry}`;
    return { status: "failed", reason: plan.state, bin, next };
  }
  if (options.dryRun) {
    if (gatewayUnverified) return { status: "unverified", reason: "gateway_unverified", bin, next: `Run without --dry-run to verify the gateway before connecting ${hostNames[target]}.` };
    return { status: "would_connect", bin };
  }
  const result = target === "claude" ? await installClaude(install, true) : await installCodex(install, true);
  if (result.status === "ok") return { status: "connected", bin };
  return { status: "failed", reason: result.reason, bin, next: typeof result.next === "string" ? result.next : retry };
}

async function report(target: (typeof reportOnly)[number], options: Options, vault: Vault): Promise<Host | null> {
  const bin = await resolveHostBinary(target, interactiveSearchDirs());
  if (!bin) return null;
  return { status: "found_not_changed", bin, next: commandLine(["thehivecomb", "v2", "gateway", "install", "--target", target, `--${target}-bin`, bin, "--gateway-dir", options.gatewayDir, "--vault-root", vault.root, "--port", String(options.port), "--json", "--apply"]) };
}

async function firstSkill(root: string): Promise<string | null> {
  const names = (await fs.readdir(root).catch(() => [])).sort();
  for (const name of names) if (await fs.stat(path.join(root, name, "SKILL.md")).then((stat) => stat.isFile(), () => false)) return name;
  return null;
}

async function call(port: number, token: string, name: string, args: Record<string, unknown>): Promise<Record<string, unknown> | number> {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST", signal: AbortSignal.timeout(10_000), headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  if (!response.ok) return response.status;
  const body: unknown = await response.json();
  const content = isRecord(body) && isRecord(body.result) ? body.result.structuredContent : null;
  return isRecord(content) ? content : 0;
}

async function checkSkill(port: number, { skill }: PreparedVault, token: string | null): Promise<Check> {
  const query = skill.replace(/[-_]+/g, " ");
  if (token === null) return { status: "skipped", query };
  try {
    const found = await call(port, token, "search", { query, limit: 5 });
    if (typeof found === "number") return { status: "failed", query, reason: found === 401 ? "port_answers_for_another_gateway" : `search_http_${found}` };
    const candidates = Array.isArray(found.candidates) ? found.candidates.filter(isRecord) : [];
    const top = candidates.find((candidate) => candidate.name === skill) ?? candidates[0];
    if (!top || typeof top.handle !== "string") return { status: "failed", query, reason: "search_found_nothing" };
    const loaded = await call(port, token, "load", { handle: top.handle });
    if (typeof loaded === "number" || loaded.status !== "ok" || typeof loaded.name !== "string" || loaded.name !== top.name) {
      return { status: "failed", query, reason: "load_failed" };
    }
    return { status: "ok", query, loaded: loaded.name };
  } catch {
    return { status: "failed", query, reason: "gateway_unreachable" };
  }
}

async function check(options: Options, vault: PreparedVault): Promise<Check> {
  if (options.dryRun) return checkSkill(options.port, vault, null);
  const vaultRoot = await fs.realpath(vault.root);
  const { entry, token } = await enrollHarness(options.gatewayDir, { mode: "owner_vault", host: "init-check", vaultRoot });
  try {
    return await checkSkill(options.port, vault, token);
  } finally {
    await revokeHarness(options.gatewayDir, entry.id);
  }
}

function summary(result: { status: string; vault: Vault; gateway: Gateway; hosts: Record<string, Host>; check: Check; next: string; privacy?: string }): string {
  const lines = [`TheHiveComb init${result.status === "preview" ? " (dry run: nothing changed)" : ""}`];
  const vault = result.vault.plan ?? (result.vault.created ? `sample vault created at ${result.vault.root}` : `using ${result.vault.root}`);
  lines.push(`  Vault        ${vault}`);
  const gateway = {
    already_running: `already running at ${result.gateway.url}`,
    unverified: `a listener answered at ${result.gateway.url}; dry run did not verify it`,
    autostart: `started at ${result.gateway.url}; it starts again at every login`,
    background: `running in the background at ${result.gateway.url}${result.gateway.pid ? ` (pid ${result.gateway.pid})` : ""}`,
    would_start: `would start at ${result.gateway.url}`,
    failed: "could not start",
  }[result.gateway.mode];
  lines.push(`  Gateway      ${gateway}`);
  if (result.gateway.note && result.gateway.mode !== "autostart") lines.push(`               ${result.gateway.note}`);
  for (const [target, host] of Object.entries(result.hosts)) {
    const label = (hostNames[target] ?? target).padEnd(12);
    const text = { connected: "connected", already_connected: "already connected", would_connect: "would connect", not_found: "not found on this machine", failed: `not connected (${host.reason ?? "failed"})`, unverified: `not checked (${host.reason ?? "unverified"})`, found_not_changed: "found, left unchanged" }[host.status];
    lines.push(`  ${label} ${text}`);
    if (host.next && host.status !== "not_found") lines.push(`               ${host.status === "found_not_changed" ? "To connect it: " : ""}${host.next}`);
  }
  const check = result.check.status === "ok" ? `searched "${result.check.query}" and loaded ${result.check.loaded}`
    : result.check.status === "skipped" ? `would search "${result.check.query}" and load the top match` : `failed (${result.check.reason})`;
  lines.push(`  Check        ${check}`);
  if (result.privacy) lines.push(`  Privacy      ${result.privacy}`);
  lines.push("", result.next, "");
  return lines.join("\n");
}

/** `thehivecomb init`: start the gateway, make a sample vault if there is none, connect the agent hosts found here, and prove a skill loads. */
export async function runInit(argv: string[]): Promise<number> {
  const options = parse(argv);
  if (typeof options === "string") {
    process.stderr.write(`${options}\n\nUsage: thehivecomb init [--dry-run] [--json] [--vault-root <dir>] [--gateway-dir <dir>] [--port <n>] [--hosts claude,codex|none]\n`);
    return 2;
  }
  const vault = await chooseVault(options);
  const skill = vault.plan ? sampleSkills[0].folder : await firstSkill(vault.root);
  if (!skill) {
    const missing = !(await isDir(vault.root));
    const next = missing
      ? "Choose an existing folder with --vault-root or omit it to use the sample vault."
      : "Add a skill folder containing SKILL.md or choose another folder with --vault-root.";
    const problem = missing
      ? { reason: "vault_root_not_found" }
      : { reason: "check_failed", check: { status: "failed", query: "", reason: "vault_has_no_skills" }, hosts: {} };
    const failure = { schema_version: schema, status: "failed", vault, ...problem, next };
    const message = missing ? "Folder not found" : "No skills found";
    process.stdout.write(options.json ? `${JSON.stringify(failure)}\n` : `TheHiveComb init\n  ${message}: ${vault.root}\n\n${next}\n`);
    return 1;
  }
  const prepared = { ...vault, skill };
  const gateway = await startGateway(options);
  const proof: Check = gateway.mode === "failed" ? { status: "failed", query: "", reason: "gateway_not_running" } : await check(options, prepared);
  const hosts: Record<string, Host> = {};
  if (gateway.mode !== "failed" && (options.dryRun || proof.status === "ok")) {
    for (const target of options.hosts) hosts[target] = await connect(target, options, prepared, gateway.mode === "unverified");
  }
  for (const target of reportOnly) {
    const found = await report(target, options, vault);
    if (found) hosts[target] = found;
  }
  const connected = options.hosts.filter((target) => ["connected", "already_connected", "would_connect"].includes(hosts[target]?.status ?? ""));
  const hostFailures = options.hosts.some((target) => hosts[target]?.status === "failed");
  const hostNeedsAttention = options.hosts.some((target) => ["failed", "unverified"].includes(hosts[target]?.status ?? ""));
  const status = options.dryRun ? "preview"
    : gateway.mode === "failed" || proof.status !== "ok" ? "failed"
    : connected.length === 0 || connected.length < options.hosts.filter((target) => hosts[target]?.status !== "not_found").length ? "degraded" : "ok";
  const reason = status === "preview" ? "nothing_changed" : gateway.mode === "failed" ? "gateway_not_running" : proof.status !== "ok" ? "check_failed"
    : hostFailures ? "some_hosts_failed" : connected.length === 0 ? "no_host_connected" : status === "degraded" ? "some_hosts_failed" : "ready";
  const next = proof.status === "ok" && status === "ok" ? `Next: open a new ${connected.map((target) => hostNames[target]).join(" or ")} session and ask it to find and load ${proof.loaded} from TheHiveComb.`
    : status === "preview" && hostNeedsAttention ? "Review the host line above and use its verification or recovery command."
    : status === "preview" ? "Run again without --dry-run to do it."
    : reason === "no_host_connected" ? "No agent host was connected. Install Claude Code or Codex, then run thehivecomb init again."
    : "Fix the line marked above, then run thehivecomb init again. It only repeats what is missing.";
  const privacy = "When active, prompt hooks send prompt text to the local gateway. If you configure TypeSafe, Jev can receive prompt text and candidate skill details.";
  const disclose = connected.some(target => hosts[target]?.status !== "would_connect");
  const result = { status, vault, gateway, hosts, check: proof, next, ...(disclose ? { privacy } : {}) };
  process.stdout.write(options.json ? `${JSON.stringify({ schema_version: schema, reason, ...result })}\n` : summary(result));
  return status === "ok" || status === "preview" ? 0 : 1;
}

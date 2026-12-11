#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  alive, build, buildInfo, childEnv, cli, cliJs, currentRunId, exists, fail, fixtureSkills, guardInside, guardRoot, hostNames, http,
  isolatedPath, launcher, leaks, listenerPids, liveGatewayPort, loadState, nodeMajor, ownerOnly, ownsGateway, repoCli, repoRoot, rpc, rpcBody, runDirOf, say, saveState,
  sleep, statePath, tool, verifyRoot, within, writeEvidence, writeFixtureVault,
} from "./lib/core.mjs";
import { featureNames, loadFeature } from "./features/index.mjs";
import { fixturesBuilt, hostFlags, hostLayout, refusingLaunchctl, writeStandins } from "./lib/standins.mjs";

const mark = "FIXTURE (verify-thehivecomb scaffolding, safe to delete)";

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      if (["rebuild", "json", "no-token"].includes(name)) flags[name] = true;
      else flags[name] = argv[++i];
    } else positional.push(arg);
  }
  return { positional, flags };
}

function sqliteWorks() {
  const probe = spawnSync(process.execPath, ["--input-type=module", "-e", 'import { DatabaseSync } from "node:sqlite"; new DatabaseSync(":memory:").close();'], { encoding: "utf8" });
  return probe.status === 0;
}

function resolvedCommands(runDir) {
  const run = spawnSync("sh", ["-c", 'for name do command -v "$name" || exit 1; done', "resolve-stand-ins", ...hostNames, "launchctl"], { encoding: "utf8", env: { ...childEnv(runDir), PATH: isolatedPath(runDir) } });
  return run.status === 0 ? run.stdout.trim().split("\n").filter(Boolean) : [];
}

function listenerProbeAvailable() {
  return spawnSync("lsof", ["-v"], { stdio: "ignore" }).status === 0;
}

async function doctor(flags) {
  const checks = [];
  const add = (name, ok, detail, fatal = true) => checks.push({ name, ok, detail, fatal });
  add("node_major_26", nodeMajor === 26, `node ${process.versions.node} (the gateway refuses to serve below 26)`);
  add("node_sqlite", sqliteWorks(), "node:sqlite opens a database (the local stores need it)");
  const listenerProbe = listenerProbeAvailable();
  add("listener_probe_available", listenerProbe, "lsof is required to prove which process owns a listening port");
  const info = buildInfo();
  add("dist_built", info.dist_built, cliJs);
  add("dist_fresh", info.dist_built && !info.dist_stale, info.dist_stale ? "src/ or tests/ is newer than dist/: run `control.mjs launch --rebuild` (or npm run build)" : `built from ${info.branch}@${info.head}${info.src_dirty ? " (src has uncommitted changes)" : ""}`);
  add("stand_in_fixtures_built", fixturesBuilt(), "dist/tests/fixtures holds the compiled claude, codex, openclaw and hermes stand-ins");
  let launcherOk = true;
  try {
    fs.accessSync(launcher, fs.constants.X_OK);
  } catch {
    launcherOk = false;
  }
  add("launcher_executable", launcherOk, launcher);
  let rootOk = true;
  try {
    guardRoot(verifyRoot);
    let ancestor = verifyRoot;
    while (!exists(ancestor)) ancestor = path.dirname(ancestor);
    rootOk = fs.statSync(ancestor).isDirectory();
    fs.accessSync(ancestor, fs.constants.W_OK | fs.constants.X_OK);
  } catch {
    rootOk = false;
  }
  add("verify_root_writable", rootOk, verifyRoot);
  add("live_gateway_port_untouched", true, `the live gateway's default port is ${liveGatewayPort}; this skill never binds it and checks its own pids are not on it`, false);

  const id = currentRunId(flags);
  let state = null;
  if (id && fs.existsSync(statePath(id))) state = JSON.parse(fs.readFileSync(statePath(id), "utf8"));
  if (!state || state.cleaned_at) {
    add("run", false, state ? `run ${state.id} is cleaned up` : "no run launched yet", false);
  } else {
    const found = resolvedCommands(state.run_dir);
    add("path_is_isolated", found.length === 5 && found.every((file) => within(file, state.bin_dir)), found.join(", "));
    const refuses = spawnSync(path.join(state.bin_dir, "launchctl"), ["bootstrap", "gui/0", "x"], { encoding: "utf8" });
    add("launchctl_stand_in_refuses", refuses.status === 5 && fs.readFileSync(path.join(state.bin_dir, "launchctl"), "utf8") === refusingLaunchctl, "bootstrap exits 5, so init falls back to a background gateway and no launchd job exists");
    add("gateway_pid_alive", alive(state.pid), `pid ${state.pid}`);
    const ours = alive(state.pid) && ownsGateway(state.pid, state.gateway_dir, state.port);
    add("gateway_is_ours", ours, ours ? "the pid's command line carries this run's gateway dir (or, where ps is not allowed, it is the one listening on this run's port)" : `pid ${state.pid} does not run against ${state.gateway_dir}`);
    add("port_owned_by_us", listenerProbe && listenerPids(state.port).includes(state.pid), `port ${state.port}`);
    add("port_is_not_the_live_default", state.port !== liveGatewayPort, `the live gateway's default port is ${liveGatewayPort}`);
    try {
      const noAuth = await http(state, rpcBody("initialize"), { token: "" });
      add("no_token_is_401", noAuth.status === 401, `HTTP ${noAuth.status}`);
      const init = await http(state, rpcBody("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "verify-thehivecomb", version: "0" } }));
      const instructions = init.json?.result?.instructions ?? "";
      add("initialize_names_fixture_vault", init.status === 200 && instructions.includes(`Vault: ${Object.keys(fixtureSkills).length} skills`), instructions.slice(0, 120));
      const found = await http(state, rpcBody("tools/call", { name: "search", arguments: { query: "landing page typography" } }));
      add("search_is_usable", found.json?.result?.structuredContent?.candidates?.[0]?.name === "verify-landing-typography", "search returns the fixture skill (ready means usable, not just listening)");
    } catch (error) {
      add("gateway_answers_http", false, String(error?.message ?? error));
    }
    const left = leaks(state);
    add("nothing_leaked_to_the_account", Object.values(left).every((list) => list.length === 0), JSON.stringify(left));
  }
  const ok = checks.filter((check) => check.fatal).every((check) => check.ok);
  say({ ok, run: state && !state.cleaned_at ? state.id : null, build: info, checks });
  process.exit(ok ? 0 : 1);
}

async function launch(flags) {
  if (nodeMajor !== 26) fail(`node 26 is required (this is ${process.versions.node})`);
  if (!listenerProbeAvailable()) fail("lsof is required to prove the run owns its listening port; use a disposable box that provides lsof");
  guardRoot(verifyRoot);
  const info = buildInfo();
  if (flags.rebuild || info.dist_stale) build();
  if (!fixturesBuilt()) fail("dist/tests/fixtures is missing the stand-ins: run `npm run build`");
  const id = flags.run ?? `v-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}-${randomBytes(2).toString("hex")}`;
  const runDir = runDirOf(id);
  if (fs.existsSync(runDir)) fail(`run ${id} already exists at ${runDir}`);
  fs.mkdirSync(verifyRoot, { recursive: true, mode: ownerOnly });
  fs.mkdirSync(runDir, { mode: ownerOnly });
  for (const dir of ["vault", "gateway", "home", "tmp", "evidence", "bin"]) fs.mkdirSync(path.join(runDir, dir), { mode: ownerOnly });
  const runReal = fs.realpathSync(runDir);
  const state = {
    id, run_dir: runReal, vault: path.join(runReal, "vault"), gateway_dir: path.join(runReal, "gateway"), home: path.join(runReal, "home"),
    bin_dir: path.join(runReal, "bin"), evidence_dir: path.join(runReal, "evidence"), started_at: new Date().toISOString(),
    build: buildInfo(), host: "verify", labels: [], init_pids: [], init_gateways: [],
  };
  writeFixtureVault(state.vault, mark);
  await writeStandins(state.bin_dir);
  saveState(state);
  fs.writeFileSync(path.join(verifyRoot, "current"), id);

  const enrolled = repoCli(state, ["enroll", "--gateway-dir", state.gateway_dir, "--mode", "owner-vault", "--host", state.host, "--vault-root", state.vault]);
  if (enrolled.exit !== 0 || !enrolled.json?.token) fail("gateway enroll failed", { stdout: enrolled.stdout, stderr: enrolled.stderr });
  state.token = enrolled.json.token;
  state.harness_id = enrolled.json.harness_id;

  const log = fs.openSync(path.join(state.run_dir, "gateway.log"), "a");
  const child = spawn(process.execPath, [cliJs, "v2", "gateway", "serve", "--gateway-dir", state.gateway_dir, "--port", "0", "--json"], {
    cwd: repoRoot, env: childEnv(state.run_dir), detached: true, stdio: ["ignore", log, log],
  });
  child.unref();
  state.pid = child.pid;
  saveState(state);
  let port = null;
  for (let i = 0; i < 100 && !port; i += 1) {
    await sleep(100);
    const line = fs.readFileSync(path.join(state.run_dir, "gateway.log"), "utf8").split("\n").find((row) => row.includes('"listening"'));
    if (line) port = JSON.parse(line).port;
    if (!alive(child.pid)) break;
  }
  if (!port) {
    await cleanup({ run: id }, { quiet: true });
    fail("the gateway did not report listening", { log: path.join(state.run_dir, "gateway.log") });
  }
  state.port = port;
  state.url = `http://127.0.0.1:${port}/mcp`;
  saveState(state);
  say({ ok: true, run: id, url: state.url, port, pid: state.pid, harness_id: state.harness_id, vault: state.vault, gateway_dir: state.gateway_dir, evidence_dir: state.evidence_dir, bin_dir: state.bin_dir, build: state.build, note: "Run `control.mjs doctor` next. The token is in state.json (0600) and is redacted from evidence." });
}

async function drive(feature, flags) {
  const state = loadState(flags);
  if (!feature) fail(`name a feature: ${featureNames.join(", ")}, or all`);
  if (!alive(state.pid)) fail(`the run's gateway (pid ${state.pid}) is not running: run \`control.mjs doctor\` and relaunch`);
  const names = feature === "all" ? featureNames : [feature];
  for (const name of names) if (!featureNames.includes(name)) fail(`unknown feature ${name}: ${featureNames.join(", ")}`);
  const results = [];
  for (const name of names) results.push(await (await loadFeature(name))(state));
  const left = leaks(state);
  const clean = Object.values(left).every((list) => list.length === 0);
  const ok = results.every((row) => row.pass) && clean;
  const summary = {
    ok, run: state.id, evidence_dir: state.evidence_dir, leaks_to_the_account: left, steps: results.reduce((count, row) => count + row.steps.length, 0),
    results: results.map((row) => ({ feature: row.feature, pass: row.pass, steps: row.steps.map((step) => `${step.pass ? "PASS" : "FAIL"} ${step.file}${step.failed.length ? ` (${step.failed.join("; ")})` : ""}`) })),
  };
  writeEvidence(state, path.join(state.evidence_dir, `summary-${names.join("+")}.json`), summary);
  say(summary);
  process.exit(ok ? 0 : 1);
}

const driven = ["enroll", "list", "revoke", "usage", "hint", "scope", "skills", "types", "pins", "install", "uninstall", "assign"];

function checkGw(state, args) {
  const op = args[0];
  const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  if (!driven.includes(op)) fail(`gw ${op} is not driven from this skill: it ${op.startsWith("autostart") ? "loads a job into this account's launchd" : "calls a host binary or a paid model"}, which no HOME isolates. Driven: ${driven.join(", ")}`);
  const loopback = (url) => {
    try {
      return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);
    } catch {
      return false;
    }
  };
  if (op === "hint" && valueOf("--action") === "set") {
    if (!loopback(valueOf("--base-url")) || (valueOf("--predict-base-url") !== undefined && !loopback(valueOf("--predict-base-url")))) fail("gw hint --action set may only point --base-url (and --predict-base-url) at a loopback stand-in; the hosted model is a paid call");
  }
  for (const flag of ["--gateway-dir", "--vault-root", "--skills-dir"]) if (valueOf(flag) !== undefined) guardInside(state, valueOf(flag), flag);
  if (op === "pins" && valueOf("--skills-dir") === undefined) fail("gw pins needs --skills-dir inside this run: the default would be an account folder");
  if (["install", "uninstall", "assign"].includes(op)) {
    const target = op === "assign" ? "openclaw" : valueOf("--target");
    if (!hostNames.includes(target)) fail(`gw ${op} needs --target ${hostNames.join("|")}`);
    const flagsNeeded = hostFlags(hostLayout(state, "x"), target).filter((_, i) => i % 2 === 0);
    for (const flag of flagsNeeded) {
      if (valueOf(flag) === undefined) fail(`gw ${op} --target ${target} needs ${flag} pointing inside this run (use {bin} and {hosts}): without it the command would act on this account's own ${target}`);
      guardInside(state, valueOf(flag), flag);
    }
  }
}

async function adhoc(kind, positional, flags) {
  const state = loadState(flags);
  const [first, second] = positional;
  const parse = (text) => {
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return fail(`not JSON: ${text}`);
    }
  };
  let doc;
  if (kind === "tool") {
    if (!first) fail("usage: control.mjs tool <name> [argsJson]");
    doc = { request: { tool: first, arguments: parse(second) }, response: await tool(state, first, parse(second)) };
  } else if (kind === "rpc") {
    if (!first) fail("usage: control.mjs rpc <method> [paramsJson] [--no-token]");
    doc = { request: { method: first, params: parse(second) }, response: await rpc(state, first, parse(second), flags["no-token"] ? { token: "" } : {}) };
  } else {
    if (!first) fail("usage: control.mjs gw <operation> [flags...]   ({vault} {harness} {gateway} {bin} {hosts} {run} are substituted; --gateway-dir and --json are added)");
    const sub = { "{vault}": state.vault, "{harness}": state.harness_id, "{gateway}": state.gateway_dir, "{bin}": state.bin_dir, "{hosts}": path.join(state.run_dir, "hosts"), "{run}": state.run_dir };
    const args = positional.filter((arg) => arg !== "--json").map((arg) => sub[arg] ?? arg.replace(/\{(bin|hosts|run)\}/g, (_, key) => sub[`{${key}}`]));
    checkGw(state, args);
    if (!args.includes("--gateway-dir")) args.push("--gateway-dir", state.gateway_dir);
    doc = { response: cli(state, args) };
  }
  const file = path.join(state.evidence_dir, "adhoc", `${new Date().toISOString().replace(/[:.]/g, "-")}-${kind}.json`);
  const text = writeEvidence(state, file, { at: new Date().toISOString(), kind, ...doc });
  process.stdout.write(`${text}\n`);
}

async function stop(pid, gatewayDir, port, report, label) {
  if (!pid || !alive(pid)) return;
  if (!ownsGateway(pid, gatewayDir, port)) fail(`pid ${pid} is alive but is not this run's ${label}; not killing it`);
  process.kill(pid, "SIGTERM");
  for (let i = 0; i < 50 && alive(pid); i += 1) await sleep(100);
  if (alive(pid)) {
    process.kill(pid, "SIGKILL");
    await sleep(200);
  }
  report.stopped.push({ label, pid });
}

async function cleanup(flags, { quiet = false } = {}) {
  const state = loadState(flags, { allowCleaned: true });
  guardRoot(state.run_dir);
  if (!within(state.run_dir, fs.realpathSync(verifyRoot))) fail(`run dir ${state.run_dir} is not under ${verifyRoot}`);
  const report = { run: state.id, stopped: [], removed: [], leaks_to_the_account: state.cleaned_at ? null : leaks(state) };
  await stop(state.pid, state.gateway_dir, state.port, report, "gateway");
  for (const { dir, port } of state.init_gateways ?? []) {
    const pidFile = path.join(dir, "init-gateway.pid");
    const pid = exists(pidFile) ? Number(fs.readFileSync(pidFile, "utf8")) : 0;
    await stop(pid, dir, port, report, "init gateway");
  }
  if (!state.cleaned_at) {
    for (const entry of fs.readdirSync(state.run_dir)) {
      if (entry === "evidence" || entry === "state.json" || entry === "gateway.log") continue;
      fs.rmSync(path.join(state.run_dir, entry), { recursive: true, force: true });
      report.removed.push(entry);
    }
  }
  const kept = { ...state, token: "REMOVED", cleaned_at: state.cleaned_at ?? new Date().toISOString() };
  fs.writeFileSync(statePath(state.id), JSON.stringify(kept, null, 2), { mode: 0o600 });
  report.port_free = state.port ? listenerPids(state.port).length === 0 : null;
  report.evidence_dir = state.evidence_dir;
  report.evidence_still_there = fs.existsSync(state.evidence_dir) && fs.readdirSync(state.evidence_dir).length > 0;
  if (!quiet) say({ ok: report.port_free !== false && report.evidence_still_there !== false, ...report });
}

function listEvidence(flags) {
  const state = loadState(flags, { allowCleaned: true });
  const files = fs.readdirSync(state.evidence_dir, { recursive: true }).map(String).filter((name) => name.endsWith(".json")).sort();
  say({ run: state.id, evidence_dir: state.evidence_dir, files });
}

const usage = `control.mjs: verify TheHiveComb against an isolated gateway (never ~/.theangryskills, ~/.claude, ~/.codex or ~/.openclaw)

  doctor [--run id]            read-only: is this checkout and run worth driving? exit 1 if not
  launch [--rebuild] [--run id]  build if stale, scaffold a fixture vault and stand-in hosts, enroll + serve an isolated gateway on a free port
  drive <feature|all>          run a mapped journey and write evidence: ${featureNames.join(" | ")}
  tool <name> [argsJson]       one MCP tools/call against the run's gateway (evidence/adhoc/)
  rpc <method> [paramsJson] [--no-token]  one raw JSON-RPC call, e.g. theangryskills/hint_record
  gw <operation> [flags]       repo CLI \`v2 gateway <operation>\` with --gateway-dir/--json added; {vault} {harness} {gateway} {bin} {hosts} {run} expand
  evidence                     list the run's evidence files
  cleanup                      stop everything this run started, remove scratch state, KEEP evidence

Environment: THEHIVECOMB_VERIFY_ROOT (default /tmp/thehivecomb-verify) holds one folder per run.
`;

const argv = process.argv.slice(2);
const { positional, flags } = parseArgs(argv);
const [command, ...rest] = positional;

function gwPassthroughArgs() {
  const raw = argv.slice(argv.indexOf("gw") + 1);
  const at = raw.indexOf("--run");
  const run = at === -1 ? undefined : raw.splice(at, 2)[1];
  return { raw, run };
}

switch (command) {
  case "gw": {
    const { raw, run } = gwPassthroughArgs();
    await adhoc("gw", raw, run ? { ...flags, run } : flags);
    break;
  }
  case "doctor":
    await doctor(flags);
    break;
  case "launch":
    await launch(flags);
    break;
  case "drive":
    await drive(rest[0], flags);
    break;
  case "tool":
  case "rpc":
    await adhoc(command, rest, flags);
    break;
  case "evidence":
    listEvidence(flags);
    break;
  case "cleanup":
    await cleanup(flags);
    break;
  default:
    process.stdout.write(usage);
    process.exit(command ? 2 : 0);
}

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../../..");
export const cliJs = path.join(repoRoot, "dist/src/cli.js");
export const launcher = path.join(repoRoot, "bin/thehivecomb");
export const realHome = os.userInfo().homedir;
export const verifyRoot = path.resolve(process.env.THEHIVECOMB_VERIFY_ROOT ?? "/tmp/thehivecomb-verify");
export const liveFolders = [".theangryskills", ".openclaw", ".codex", ".claude", ".agents", ".hermes"].map((name) => path.join(realHome, name));
export const liveGatewayPort = 4791;
export const nodeMajor = Number(process.versions.node.split(".")[0]);
export const ownerOnly = 0o700;
export const strippedEnv = /^(OPENCLAW_|CODEX_|CLAUDE_CONFIG|THEANGRYSKILLS_|THEHIVECOMB_|HERMES_|GROK_|MAP_|VAULT_|GATEWAY_|FAKE_)/;
export const hostNames = ["claude", "codex", "openclaw", "hermes"];

export const fixtureSkills = {
  "verify-landing-typography": {
    description: "Polish landing page typography, type scale and layout",
    body: "# Landing typography\nCANARY-BODY-landing-7f3a\nRead refs/guide.md before changing the type scale.\n",
    files: { "refs/guide.md": "CANARY-GUIDE-TEXT-7f3a\nUse a 1.25 type scale.\n" },
  },
  "verify-auth-audit": {
    description: "Audit authentication flows, session handling and threat models",
    body: "# Auth audit\nCANARY-BODY-auth-91c2\n",
    files: {},
  },
  "verify-release-notes": {
    description: "Draft release notes and changelog entries from merged pull requests",
    body: "# Release notes\nCANARY-BODY-release-55d0\n",
    files: {},
  },
  "verify-sql-review": {
    description: "Review SQL migrations for locking and rollback safety",
    body: "# SQL review\nCANARY-BODY-sql-0be8\n",
    files: {},
  },
};

export const fail = (message, extra = {}) => {
  process.stdout.write(`${JSON.stringify({ ok: false, error: message, ...extra }, null, 2)}\n`);
  process.exit(1);
};
export const say = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const sha = (text) => createHash("sha256").update(text).digest("hex");
export const within = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};
export const exists = (file) => {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
};

export function guardRoot(dir) {
  const real = path.resolve(dir);
  for (const live of liveFolders) if (within(real, live) || within(live, real)) fail(`refusing ${real}: it overlaps ${live}, which this skill must never touch`);
  if (within(real, repoRoot)) fail(`refusing ${real}: evidence and scratch state must live outside the repo`);
}

export function guardInside(state, file, what) {
  const real = path.resolve(file);
  if (!within(real, state.run_dir)) fail(`refusing ${what} ${real}: it is outside this run's folder ${state.run_dir}`);
  guardRoot(real);
}

export const runDirOf = (id) => path.join(verifyRoot, id);
export const statePath = (id) => path.join(runDirOf(id), "state.json");

export function childEnv(runDir) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (strippedEnv.test(key)) continue;
    env[key] = value;
  }
  env.HOME = path.join(runDir, "home");
  env.TMPDIR = path.join(runDir, "tmp");
  env.PATH = isolatedPath(runDir);
  env.NODE_NO_WARNINGS = "1";
  return env;
}

export function isolatedPath(runDir) {
  return [path.join(runDir, "bin"), path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter);
}

export const saveState = (state) => fs.writeFileSync(statePath(state.id), JSON.stringify(state, null, 2), { mode: 0o600 });

export function currentRunId(flags) {
  if (flags.run) return flags.run;
  try {
    return fs.readFileSync(path.join(verifyRoot, "current"), "utf8").trim();
  } catch {
    return null;
  }
}

export function loadState(flags, { allowCleaned = false } = {}) {
  const id = currentRunId(flags);
  if (!id) fail("no run: start one with `control.mjs launch`");
  let state;
  try {
    state = JSON.parse(fs.readFileSync(statePath(id), "utf8"));
  } catch {
    fail(`run ${id} has no state.json under ${verifyRoot}`);
  }
  if (state.cleaned_at && !allowCleaned) fail(`run ${state.id} was already cleaned up; evidence is at ${state.evidence_dir}`);
  return state;
}

export function enrolledTokenHashes(dir, hashes = new Set()) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    if (entry.name !== "harnesses") enrolledTokenHashes(full, hashes);
    else for (const name of fs.readdirSync(full)) if (/^[0-9a-f]{64}\.json$/.test(name)) hashes.add(name.slice(0, 64));
  }
  return hashes;
}

export function redact(state, value) {
  const hashes = enrolledTokenHashes(state.run_dir);
  return JSON.stringify(value, null, 2)
    .replace(/(Bearer |_API_KEY=)[0-9a-f]{64}/g, "$1REDACTED_TOKEN")
    .replace(/[0-9a-f]{64}/g, (hex) => (hashes.has(sha(hex)) ? "REDACTED_TOKEN" : hex));
}

export function writeEvidence(state, file, value) {
  const text = redact(state, value);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return text;
}

function newestMtime(dir) {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestMtime(full));
    else if (entry.name.endsWith(".ts")) newest = Math.max(newest, fs.statSync(full).mtimeMs);
  }
  return newest;
}

export function buildInfo() {
  const git = (...args) => spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" }).stdout.trim();
  const distBuilt = fs.existsSync(cliJs);
  const stale = !distBuilt || ["src", "tests"].some((dir) => newestMtime(path.join(repoRoot, dir)) > fs.statSync(cliJs).mtimeMs);
  return { head: git("rev-parse", "--short", "HEAD"), branch: git("branch", "--show-current"), src_dirty: git("status", "--porcelain", "--", "src") !== "", dist_built: distBuilt, dist_stale: stale };
}

export function build() {
  const run = spawnSync("npm", ["run", "build"], { cwd: repoRoot, encoding: "utf8" });
  if (run.status !== 0) fail("npm run build failed", { stdout: run.stdout.slice(-2000), stderr: run.stderr.slice(-2000) });
}

export function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
export function commandOf(pid) {
  const run = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  return run.status === 0 ? run.stdout.trim() : null;
}
export function listenerPids(port) {
  const out = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"], { encoding: "utf8" }).stdout ?? "";
  return out.split("\n").filter((line) => line.startsWith("p")).map((line) => Number(line.slice(1)));
}
export function ownsGateway(pid, gatewayDir, port) {
  const command = commandOf(pid);
  return command === null ? listenerPids(port).includes(pid) : command.includes(gatewayDir);
}

export function portAnswers(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

export async function stopInitGateway({ dir: gatewayDir, port }) {
  const pidFile = path.join(gatewayDir, "init-gateway.pid");
  const pid = exists(pidFile) ? Number(fs.readFileSync(pidFile, "utf8")) : 0;
  if (!pid || !alive(pid)) return { pid: pid || null, stopped: false };
  if (!ownsGateway(pid, gatewayDir, port)) fail(`pid ${pid} is alive but is not the init gateway for ${gatewayDir}; not killing it`);
  process.kill(pid, "SIGTERM");
  for (let i = 0; i < 50 && alive(pid); i += 1) await sleep(100);
  if (alive(pid)) process.kill(pid, "SIGKILL");
  return { pid, stopped: true };
}

export async function callTool(port, token, name, args) {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = await response.json().catch(() => null);
  return { http: response.status, result: json?.result?.structuredContent ?? null };
}

export function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address !== null && typeof address === "object" ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export function launchdJobState(label) {
  const run = spawnSync("/bin/launchctl", ["print", `gui/${process.getuid()}/${label}`], { encoding: "utf8" });
  return run.status === 113 ? "absent" : run.status === 0 ? "present" : `unknown(${run.status})`;
}

export function leaks(state) {
  const hashes = [...enrolledTokenHashes(state.run_dir)];
  const realRegistry = path.join(realHome, ".theangryskills", "gateway", "harnesses");
  const inRealRegistry = hashes.filter((hash) => exists(path.join(realRegistry, `${hash}.json`)));
  const plists = (state.labels ?? []).filter((label) => exists(path.join(realHome, "Library", "LaunchAgents", `${label}.plist`)));
  const jobs = (state.labels ?? []).filter((label) => launchdJobState(label) !== "absent");
  const liveListeners = listenerPids(liveGatewayPort).filter((pid) => [state.pid, ...(state.init_pids ?? [])].includes(pid));
  return { tokens_in_real_registry: inRealRegistry, plists_in_real_launch_agents: plists, launchd_jobs: jobs, our_pids_on_live_port: liveListeners };
}

export async function http(state, body, { token = state.token, headers = {}, method = "POST", pathname = "/mcp" } = {}) {
  const url = new URL(state.url);
  url.pathname = pathname;
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

let rpcId = 0;
export const rpcBody = (method, params = {}) => ({ jsonrpc: "2.0", id: ++rpcId, method, params });

export function treeDigest(root) {
  const hash = createHash("sha256");
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      hash.update(`${path.relative(root, full)}\0`);
      if (entry.isDirectory()) walk(full);
      else hash.update(fs.readFileSync(full));
    }
  };
  walk(root);
  return hash.digest("hex");
}

export function writeFixtureVault(dir, mark) {
  for (const [name, skill] of Object.entries(fixtureSkills)) {
    fs.mkdirSync(path.join(dir, name), { recursive: true });
    fs.writeFileSync(path.join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${skill.description}\n---\n${skill.body}`);
    for (const [file, text] of Object.entries(skill.files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, name, file), text);
    }
  }
  fs.writeFileSync(path.join(dir, "FIXTURE.txt"), `${mark}\n`);
}

export function repoCli(state, args, { env = {}, cwd = repoRoot } = {}) {
  const run = spawnSync(process.execPath, [cliJs, "v2", "gateway", ...args, "--json"], { cwd, encoding: "utf8", env: { ...childEnv(state.run_dir), ...env }, timeout: 120_000 });
  let json = null;
  try {
    json = JSON.parse(run.stdout);
  } catch {
    json = null;
  }
  return { exit: run.status, stdout: run.stdout, stderr: run.stderr, json };
}

export function product(state, args, { input, env = {}, cwd = repoRoot, timeout = 120_000 } = {}) {
  const run = spawnSync(launcher, args, {
    cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout, env: { ...childEnv(state.run_dir), ...env },
    ...(input === undefined ? {} : { input: typeof input === "string" ? input : JSON.stringify(input) }),
  });
  let body;
  try {
    body = run.stdout ? JSON.parse(run.stdout) : undefined;
  } catch {
    body = undefined;
  }
  return { command: ["bin/thehivecomb", ...args], exit: run.status, stdout: run.stdout, stderr: run.stderr, body };
}

export function recorder(state, feature) {
  const dir = path.join(state.evidence_dir, feature);
  let n = 0;
  const steps = [];
  return {
    dir,
    steps,
    async step(label, entryPoint, fn) {
      n += 1;
      const file = `${String(n).padStart(2, "0")}-${label}.json`;
      let outcome;
      try {
        outcome = await fn();
      } catch (error) {
        outcome = { input: null, output: String(error?.stack ?? error), checks: [["step threw", false]] };
      }
      const checks = (outcome.checks ?? []).map(([name, ok]) => ({ name, ok: Boolean(ok) }));
      const pass = checks.every((check) => check.ok);
      const doc = { feature, step: label, entry_point: entryPoint, at: new Date().toISOString(), input: outcome.input, output: outcome.output, checks, pass };
      writeEvidence(state, path.join(dir, file), doc);
      steps.push({ file, label, pass, failed: checks.filter((check) => !check.ok).map((check) => check.name) });
      return outcome;
    },
    finish() {
      const result = { feature, pass: steps.every((row) => row.pass), steps };
      writeEvidence(state, path.join(dir, "result.json"), result);
      return result;
    },
  };
}

export const tool = async (state, name, args) => {
  const reply = await http(state, rpcBody("tools/call", { name, arguments: args }));
  return { http: reply.status, rpc: reply.json, result: reply.json?.result?.structuredContent ?? null, isError: reply.json?.result?.isError ?? null };
};

export const rpc = async (state, method, params, options = {}) => {
  const reply = await http(state, rpcBody(method, params), options);
  const result = reply.json?.result ?? null;
  const error = reply.json?.error ?? null;
  return { http: reply.status, result, error, ...(result === null && error === null ? { body: reply.json ?? reply.text } : {}) };
};

export const cli = (state, args) => {
  const run = repoCli(state, args);
  return { command: `v2 gateway ${args.join(" ")} --json`, exit: run.exit, json: run.json, stderr: run.stderr };
};

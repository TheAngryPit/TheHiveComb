import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [target, executable] = process.argv.slice(2);
const homeFlag = { claude: "--claude-config-dir", codex: "--codex-home", openclaw: "--openclaw-state-dir", hermes: "--hermes-home" };
assert(Object.hasOwn(homeFlag, target) && path.isAbsolute(executable), "Expected a host name and the absolute path to its CLI.");
if (process.platform === "darwin") assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "Use a disposable macOS runner.");
const binary = realpathSync(executable);
using scratch = mkdtempDisposableSync(path.join(os.tmpdir(), "comb-check-"));
const home = realpathSync(scratch.path);
const gateway = path.join(home, "gateway");
const host = path.join(home, "host profile");
const agents = path.join(home, "LaunchAgents");
const label = `com.thehivecomb.check.${path.basename(home)}`;
const service = ["--label", label, "--launch-agents-dir", agents];
const flags = [`--${target}-bin`, binary, homeFlag[target], host];
const cli = path.resolve(import.meta.dirname, "../bin/thehivecomb");
const env = {
  HOME: home, PATH: process.env.PATH, TMPDIR: home, LANG: "en_US.UTF-8",
  DISABLE_AUTOUPDATER: "1", DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  OPENCLAW_SKIP_UPDATE_CHECK: "1", HERMES_HOME: host,
};
mkdirSync(host);
const original = {
  claude: { ".claude.json": '{"theme":"light","mcpServers":{"other":{"type":"http","url":"http://127.0.0.1:1/mcp"}}}\n' },
  codex: { "config.toml": '# my settings\nmodel_reasoning_effort = "medium"\n' },
  openclaw: { "openclaw.json": '{"gateway":{"mode":"local"}}\n' },
  hermes: { "config.yaml": "# my settings\nterminal:\n  cwd: .\n", ".env": '# original\nQUOTED="a b"\n' },
}[target];
for (const [file, text] of Object.entries(original)) writeFileSync(path.join(host, file), text, { mode: 0o600 });
const textOf = (file) => readFileSync(path.join(host, file), "utf8");

function run(args, expectedExit = 0) {
  const result = spawnSync(cli, [...args, "--gateway-dir", gateway, "--json"], { env, cwd: home, encoding: "utf8", timeout: 420_000 });
  if (result.error) throw result.error;
  const body = JSON.parse(result.stdout);
  console.log(target, args[0] === "init" ? "init" : args[2], body.reason, body.gateway?.mode ?? "", body.hosts?.[target]?.reason ?? "");
  assert.equal(result.status, expectedExit, body.reason);
  return body;
}

async function checkOpenClaw(install) {
  const entry = JSON.parse(textOf("openclaw.json")).plugins.entries["theangry-skills"];
  assert.equal(entry.enabled, true);
  assert.equal(entry.config.hint, false);
  assert.equal(install.hint, false);
  const { default: plugin } = await import(pathToFileURL(path.join(install.plugin_dir, "index.js")));
  const tools = new Map();
  plugin.register({
    pluginConfig: entry.config, on() {}, logger: {},
    registerTool(factory) { for (const tool of factory({})) tools.set(tool.name, tool); },
  });
  const result = await tools.get("vault_load").execute("smoke", { name: "meeting-checklist" });
  assert.equal(result.details.status, "ok");
  assert.equal(result.details.name, "meeting-checklist");
  console.log("OpenClaw hints off. Installed vault_load returned the sample skill.");
}

function compareProfile() {
  if (target === "openclaw") {
    const config = path.join(host, "openclaw.json");
    const marker = JSON.parse(textOf("openclaw.json")).plugins?.entries?.["theangry-skills"];
    if (marker !== undefined) {
      assert.deepEqual(marker, { enabled: false }, "Unexpected plugin settings after uninstall");
      const cleared = spawnSync(binary, ["config", "unset", "plugins.entries.theangry-skills"], {
        cwd: home, env: { ...env, OPENCLAW_STATE_DIR: host, OPENCLAW_CONFIG_PATH: config }, timeout: 60_000,
      });
      assert.equal(cleared.status, 0);
      console.log("OpenClaw left only its disabled marker. The optional config unset step removed it.");
    }
  }
  const files = Object.keys(original);
  for (const file of files) {
    const after = textOf(file);
    assert(!after.includes("theangry-skills") && !after.includes("MCP_THEANGRY_SKILLS_API_KEY"), `Registration left in ${file}`);
    if (file.endsWith(".json")) {
      const current = JSON.parse(after);
      const before = JSON.parse(original[file]);
      for (const key of Object.keys(before)) assert.deepEqual(current[key], before[key], `${file} changed ${key}`);
      console.log(file, "preserved keys", Object.keys(before), "host-added keys", Object.keys(current).filter((key) => !(key in before)));
    } else {
      assert(after === original[file], `${file} differs after uninstall`);
      console.log(file, "byte-for-byte match");
    }
  }
  for (const dir of ["theangry-skills", "theangry-skills-router"]) assert(!existsSync(path.join(host, "skills", dir)));
  for (const dir of ["installs", "harnesses"]) assert.equal(readdirSync(path.join(gateway, dir)).length, 0, dir);
}

const server = net.createServer().listen(0, "127.0.0.1");
await once(server, "listening");
const port = String(server.address().port);
server.close();
await once(server, "close");
const started = Number(process.env.INSTALL_STARTED_MS ?? Date.now());
const automatic = target === "claude" || target === "codex";
const init = ["init", "--port", port, ...service, "--hosts", automatic ? target : "none", ...(automatic ? flags : [])];
const registration = ["--target", target, ...flags];
try {
  assert.equal(run([...init, "--dry-run"]).status, "preview");
  assert(!existsSync(gateway));
  const first = run(init, automatic ? 0 : 1);
  assert.equal(first.check.loaded, "meeting-checklist");
  if (process.platform === "darwin") assert.equal(first.gateway.mode, "autostart");
  if (automatic) {
    assert.equal(first.hosts[target].status, "connected");
    assert.equal(run([...init, "--dry-run"]).hosts[target].status, "unverified");
    assert.equal(run(init).hosts[target].status, "already_connected");
  } else {
    assert.equal(first.reason, "no_host_connected");
    const install = run(["v2", "gateway", "install", ...registration, "--vault-root", first.vault.root, "--port", port, "--apply"]);
    if (target === "openclaw") await checkOpenClaw(install);
    if (target === "hermes") {
      const result = spawnSync(binary, ["mcp", "test", "theangry-skills"], { env, cwd: home, timeout: 120_000 });
      assert.equal(result.status, 0, "Hermes MCP test failed");
    }
  }
  const elapsed = Date.now() - started;
  console.log(`${target} ready in ${elapsed} ms`);
  assert(elapsed >= 0 && elapsed < 600_000, "Install exceeded ten minutes");
  assert.equal(run(["v2", "gateway", "uninstall", ...registration]).reason, "uninstalled");
  compareProfile();
} finally {
  const stop = run(["v2", "gateway", "stop", ...service]);
  assert(["gateway_stopped", "nothing_to_stop"].includes(stop.reason));
  assert(!existsSync(path.join(agents, `${label}.plist`)));
}
console.log(`${target} install, load and uninstall passed`);

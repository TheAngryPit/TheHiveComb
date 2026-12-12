import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const names = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
const hex64 = /^[0-9a-f]{64}$/;
const serverName = "theangry-skills";

export const distRoot = path.resolve(import.meta.dirname, "../../../../dist");

const load = (relative) => import(pathToFileURL(path.join(distRoot, relative)).href);

const walk = (dir, base = dir) => names(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return fs.lstatSync(full).isDirectory() ? walk(full, base) : [path.relative(base, full)];
});

function receiptOf(file) {
  const text = read(file);
  if (text === null) return null;
  try {
    const row = JSON.parse(text);
    return { state: row.state, harnessId: row.harness_id, tokenSha: row.token_sha256 };
  } catch {
    return "invalid";
  }
}

function commonWorld(prefix) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `formal-${prefix}-`)));
  fs.chmodSync(root, 0o700);
  const vault = path.join(root, "vault");
  fs.mkdirSync(path.join(vault, "sample-skill"), { recursive: true });
  fs.writeFileSync(path.join(vault, "sample-skill", "SKILL.md"), "---\nname: sample-skill\ndescription: A sample\n---\nbody\n");
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  process.env.HOME = home;
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CODEX_HOME;
  return { root, vault, home, gatewayDir: path.join(root, "gateway"), port: 58765 };
}

function gatewaySnapshot(world, receiptName) {
  const installs = path.join(world.gatewayDir, "installs");
  const entries = path.join(world.gatewayDir, "harnesses");
  const registry = names(entries).filter((name) => /^[0-9a-f]{64}\.json$/.test(name)).map((name) => name.slice(0, 64));
  const litter = [
    ...names(entries).filter((name) => !/^[0-9a-f]{64}\.json$/.test(name)).map((name) => `harnesses/${name}`),
    ...names(installs).filter((name) => name.startsWith(".tmp-")).map((name) => `installs/${name}`),
  ];
  return { installs, registry, litter, receipt: receiptOf(path.join(installs, receiptName)) };
}

function tokenFileOf(file, label) {
  const text = read(file);
  if (text === null) return { artifacts: [], bearing: [] };
  const token = text.trim();
  return { artifacts: [label], bearing: hex64.test(token) ? [{ where: label, sha: sha(token) }] : [] };
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const claudeOriginal = { theme: "dark", mcpServers: { other: { type: "http", url: "http://127.0.0.1:1/mcp" } } };

const claudeScenarios = [{ id: "existing-config", configText: `${JSON.stringify(claudeOriginal, null, 2)}\n` }, { id: "no-config", configText: null }];

async function claudeHost() {
  const { installClaude, uninstallClaude } = await load("src/gateway/install.js");
  const { fakeClaudeSource } = await load("tests/fixtures/fake-claude.js");
  return {
    name: "claude",
    scenarios: claudeScenarios.map((scenario) => scenario.id),
    make(scenarioId) {
      const scenario = claudeScenarios.find((entry) => entry.id === scenarioId);
      const world = commonWorld("claude");
      world.claudeHome = path.join(world.root, "claude home");
      fs.mkdirSync(world.claudeHome);
      world.bin = path.join(world.root, "claude");
      fs.writeFileSync(world.bin, fakeClaudeSource(process.execPath), { mode: 0o755 });
      world.config = path.join(world.claudeHome, ".claude.json");
      if (scenario.configText !== null) fs.writeFileSync(world.config, scenario.configText);
      world.original = scenario.configText;
      world.options = { gatewayDir: world.gatewayDir, vaultRoot: world.vault, port: world.port, claudeConfigDir: world.claudeHome, claudeBin: world.bin, serveCommand: "serve" };
      return world;
    },
    install: (world, apply) => installClaude(world.options, apply),
    uninstall: (world) => uninstallClaude(world.options),
    snapshot(world) {
      const base = gatewaySnapshot(world, "claude.json");
      const artifacts = base.registry.map((entry) => `registry:${entry.slice(0, 8)}`);
      const bearing = base.registry.map((entry) => ({ where: "registry", sha: entry }));
      const tokenFile = tokenFileOf(path.join(base.installs, "claude.token"), "token_file");
      artifacts.push(...tokenFile.artifacts);
      bearing.push(...tokenFile.bearing);
      for (const name of names(base.installs).filter((entry) => entry.includes(".theangry-"))) {
        const label = `temporary:${name}`;
        const stagedToken = tokenFileOf(path.join(base.installs, name), label);
        artifacts.push(...stagedToken.artifacts);
        bearing.push(...stagedToken.bearing);
      }
      const litter = [...base.litter, ...names(base.installs).filter((name) => !["claude.json", "claude.token"].includes(name) && !name.startsWith(".tmp-")).map((name) => `installs/${name}`)];
      let configProblem = null;
      const configText = read(world.config);
      if (configText === null && world.original !== null) configProblem = "the operator’s existing claude config disappeared";
      if (configText !== null) {
        let parsed = null;
        try { parsed = JSON.parse(configText); } catch { configProblem = "claude config no longer parses as JSON"; }
        const ours = parsed?.mcpServers?.[serverName];
        if (ours) {
          artifacts.push("mcp_registration");
          const token = /Bearer (\S+)/.exec(ours.headers?.Authorization ?? "")?.[1];
          if (token && hex64.test(token)) bearing.push({ where: "mcp_registration", sha: sha(token) });
        }
        if (parsed && !configProblem) {
          const rest = { ...parsed, mcpServers: { ...parsed.mcpServers } };
          delete rest.mcpServers[serverName];
          if (world.original === null) {
            if (Object.keys(rest.mcpServers).length === 0) delete rest.mcpServers;
            if (Object.keys(rest).length > 0) configProblem = "claude config has content nobody asked for";
          } else if (!sameJson(rest, JSON.parse(world.original))) configProblem = "the operator's own claude config content changed";
        }
      }
      const pluginDir = path.join(world.claudeHome, "skills", serverName);
      if (fs.existsSync(pluginDir)) artifacts.push(...walk(pluginDir).map((file) => `plugin:${file}`), ...(walk(pluginDir).length === 0 ? ["plugin_dir_empty"] : []));
      return { receipt: base.receipt, registry: base.registry, artifacts, bearing, litter, configProblem };
    },
    installed(world, snapshot) {
      const problems = [];
      const receipt = snapshot.receipt;
      if (!receipt || receipt === "invalid" || receipt.state !== "installed") problems.push("receipt is not in state installed");
      for (const needed of ["token_file", "mcp_registration", "plugin:SKILL.md"]) if (!snapshot.artifacts.includes(needed)) problems.push(`missing ${needed}`);
      if (!snapshot.artifacts.some((artifact) => artifact.startsWith("registry:"))) problems.push("missing registry entry");
      if (snapshot.artifacts.some((artifact) => artifact.includes(".theangry-") || artifact.startsWith("temporary:"))) problems.push("temporary file remains");
      return problems;
    },
  };
}

const codexOriginal = "# my codex settings\nmodel = \"gpt-6\"\n\n[mcp_servers.other]\nurl = \"https://example.com/mcp\"\n";
const codexHooks = `${JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "echo mine" }] }] } }, null, 2)}\n`;
const codexScenarios = [
  { id: "existing-config-and-hooks", config: codexOriginal, hooks: codexHooks },
  { id: "nothing-yet", config: null, hooks: null },
  { id: "config-without-final-newline", config: codexOriginal.trimEnd(), hooks: null },
];

async function codexHost() {
  const { installCodex, uninstallCodex } = await load("src/gateway/install-codex.js");
  const { fakeCodexSource } = await load("tests/fixtures/fake-codex.js");
  return {
    name: "codex",
    scenarios: codexScenarios.map((scenario) => scenario.id),
    make(scenarioId) {
      const scenario = codexScenarios.find((entry) => entry.id === scenarioId);
      const world = commonWorld("codex");
      world.codexHome = path.join(world.root, "codex home");
      fs.mkdirSync(world.codexHome);
      world.bin = path.join(world.root, "codex");
      fs.writeFileSync(world.bin, fakeCodexSource(process.execPath), { mode: 0o755 });
      world.config = path.join(world.codexHome, "config.toml");
      world.hooks = path.join(world.codexHome, "hooks.json");
      if (scenario.config !== null) fs.writeFileSync(world.config, scenario.config, { mode: 0o600 });
      if (scenario.hooks !== null) fs.writeFileSync(world.hooks, scenario.hooks, { mode: 0o600 });
      world.original = scenario;
      world.options = { gatewayDir: world.gatewayDir, vaultRoot: world.vault, port: world.port, codexHome: world.codexHome, codexBin: world.bin, serveCommand: "serve" };
      return world;
    },
    install: (world, apply) => installCodex(world.options, apply),
    uninstall: (world) => uninstallCodex(world.options),
    snapshot(world) {
      const base = gatewaySnapshot(world, "codex.json");
      const artifacts = base.registry.map((entry) => `registry:${entry.slice(0, 8)}`);
      const bearing = base.registry.map((entry) => ({ where: "registry", sha: entry }));
      const hookToken = tokenFileOf(path.join(base.installs, "codex.token"), "hook_token_file");
      artifacts.push(...hookToken.artifacts);
      bearing.push(...hookToken.bearing);
      const installNames = names(base.installs);
      for (const name of installNames) if (/^codex-hint-[0-9a-f]{24}\.mjs$/.test(name)) artifacts.push("hook_script");
      for (const name of names(world.codexHome).filter((entry) => entry.includes(".theangry-"))) {
        const configStage = read(path.join(world.codexHome, name));
        artifacts.push(`temporary:${name}`);
        const token = /Bearer ([0-9a-f]{64})/.exec(configStage ?? "")?.[1];
        if (token) bearing.push({ where: "config_stage", sha: sha(token) });
      }
      const litter = [...base.litter, ...installNames.filter((name) => !["codex.json", "codex.token"].includes(name) && !/^codex-hint-[0-9a-f]{24}\.mjs$/.test(name) && !name.startsWith(".tmp-")).map((name) => `installs/${name}`)];
      litter.push(...names(world.codexHome).filter((name) => name.includes(".tmp-") || name.includes(".theangry-")).map((name) => name));
      let configProblem = null;
      const configText = read(world.config);
      if (configText !== null && configText.includes(`[mcp_servers.${serverName}]`)) {
        artifacts.push("config_table");
        const token = /Bearer ([0-9a-f]{64})/.exec(configText)?.[1];
        if (token) bearing.push({ where: "config_table", sha: sha(token) });
      }
      if (configText !== null && configText.includes("# added by TheAngrySkills") && !configText.includes(`[mcp_servers.${serverName}]`)) artifacts.push("config_marker_only");
      const hooksText = read(world.hooks);
      if (hooksText !== null && /codex-hint-[0-9a-f]{24}\.mjs/.test(hooksText)) artifacts.push("hook_group");
      if (!artifacts.includes("config_table") && !artifacts.includes("config_marker_only") && configText !== world.original.config) {
        configProblem = world.original.id === "nothing-yet" && configText === ""
          ? "a new empty codex config.toml was left in nothing-yet"
          : "the operator's own codex config.toml is not byte-for-byte what it was";
      }
      if (!artifacts.includes("hook_group") && read(world.hooks) !== world.original.hooks && !(world.original.hooks !== null && sameJson(JSON.parse(read(world.hooks) ?? "null"), JSON.parse(world.original.hooks)))) configProblem = configProblem ?? "the operator's own hooks.json is not what it was";
      const skillDir = path.join(world.codexHome, "skills", serverName);
      if (fs.existsSync(skillDir)) artifacts.push(...walk(skillDir).map((file) => `skill:${file}`), ...(walk(skillDir).length === 0 ? ["skill_dir_empty"] : []));
      return { receipt: base.receipt, registry: base.registry, artifacts, bearing, litter, configProblem };
    },
    installed(world, snapshot) {
      const problems = [];
      const receipt = snapshot.receipt;
      if (!receipt || receipt === "invalid" || receipt.state !== "installed") problems.push("receipt is not in state installed");
      for (const needed of ["config_table", "hook_group", "hook_token_file", "hook_script", "skill:SKILL.md"]) if (!snapshot.artifacts.includes(needed)) problems.push(`missing ${needed}`);
      if (!snapshot.artifacts.some((artifact) => artifact.startsWith("registry:"))) problems.push("missing registry entry");
      if (snapshot.artifacts.some((artifact) => artifact.includes(".theangry-") || artifact.startsWith("temporary:"))) problems.push("temporary file remains");
      return problems;
    },
  };
}

export async function loadHost(name) {
  if (name === "claude") return claudeHost();
  if (name === "codex") return codexHost();
  throw new Error(`unknown host ${name}`);
}

export const hostNames = ["claude", "codex"];

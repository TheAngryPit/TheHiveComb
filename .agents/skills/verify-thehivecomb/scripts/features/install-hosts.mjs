import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { callTool, childEnv, exists, ownerOnly, recorder, repoCli } from "../lib/core.mjs";
import { hostFlags, hostLayout } from "../lib/standins.mjs";

const hosts = ["claude", "codex", "openclaw", "hermes"];
const read = (file) => (exists(file) ? fs.readFileSync(file, "utf8") : "");
const filesUnder = (dir) => (exists(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).sort() : []);
const hexToken = /[0-9a-f]{64}/;

export default async function run(state) {
  const rec = recorder(state, "install-hosts");
  const layout = hostLayout(state, "hosts");
  fs.rmSync(layout.base, { recursive: true, force: true });
  fs.mkdirSync(layout.base, { recursive: true, mode: ownerOnly });
  const logs = { openclaw: path.join(layout.base, "openclaw-calls.jsonl"), hermes: path.join(layout.base, "hermes-calls.jsonl") };
  const env = { FAKE_OPENCLAW_LOG: logs.openclaw, FAKE_HERMES_LOG: logs.hermes };
  const gateway = (verb, host, extra = []) => {
    const args = [verb, "--target", host, "--gateway-dir", state.gateway_dir, ...hostFlags(layout, host), ...(verb === "install" ? ["--vault-root", state.vault, "--port", String(state.port)] : []), ...extra];
    const r = repoCli(state, args, { env });
    return { command: `v2 gateway ${args.join(" ")} --json`, exit: r.exit, json: r.json, stdout: r.stdout, stderr: r.stderr };
  };
  const harnessesOf = (host) => (repoCli(state, ["list", "--gateway-dir", state.gateway_dir]).json?.harnesses ?? []).filter((row) => row.host === host);
  const calls = (host) => read(logs[host]).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const receiptFile = (host) => path.join(state.gateway_dir, "installs", `${host}.json`);
  const tokenFile = (host) => path.join(state.gateway_dir, "installs", `${host}.token`);
  const hermesEnv = () => read(path.join(layout.hermesHome, ".env"));
  const tokenOf = (host) => (host === "hermes" ? /^MCP_THEANGRY_SKILLS_API_KEY=([0-9a-f]{64})$/m.exec(hermesEnv())?.[1] ?? "" : read(tokenFile(host)).trim());
  const homeOf = (host) => ({ claude: layout.claudeConfig, codex: layout.codexHome, openclaw: layout.openclawState, hermes: layout.hermesHome })[host];
  const claudeRegistration = () => spawnSync(layout.bin("claude"), ["mcp", "get", "theangry-skills"], { encoding: "utf8", env: { ...childEnv(state.run_dir), CLAUDE_CONFIG_DIR: layout.claudeConfig } });

  const hostChecks = {
    claude: () => {
      const skills = path.join(layout.claudeConfig, "skills");
      const plugin = exists(skills) ? fs.readdirSync(skills) : [];
      const registered = claudeRegistration();
      return {
        observed: { skills: plugin, mcp_get: registered.stdout },
        checks: [
          ["the router plugin is in Claude Code's skills folder", plugin.length === 1 && exists(path.join(skills, plugin[0], "SKILL.md"))],
          ["`claude mcp get` shows the gateway URL on this run's port", registered.stdout.includes(`http://127.0.0.1:${state.port}/mcp`)],
          ["the token sits in a private file (0600)", (fs.statSync(tokenFile("claude")).mode & 0o777) === 0o600],
        ],
      };
    },
    codex: () => {
      const toml = read(path.join(layout.codexHome, "config.toml"));
      return {
        observed: { files: filesUnder(layout.codexHome), config_toml: toml },
        checks: [
          ["the router skill is written", filesUnder(layout.codexHome).includes("skills/theangry-skills/SKILL.md")],
          ["config.toml has exactly our table with this run's URL and a bearer header", toml.includes("[mcp_servers.theangry-skills]") && toml.includes(`url = "http://127.0.0.1:${state.port}/mcp"`) && /Authorization = "Bearer [0-9a-f]{64}"/.test(toml)],
        ],
      };
    },
    openclaw: () => {
      const config = JSON.parse(read(path.join(layout.openclawState, "openclaw.json")) || "{}");
      const settings = config.plugins?.entries?.["theangry-skills"]?.config ?? {};
      const verbs = calls("openclaw").map((row) => row.slice(0, 2).join(" "));
      return {
        observed: { config, openclaw_calls: calls("openclaw") },
        checks: [
          ["OpenClaw's own commands linked and enabled the plugin", config.plugins?.entries?.["theangry-skills"]?.enabled === true && config.plugins?.load?.paths?.length === 1],
          ["the plugin settings point at this run's gateway, token file and vault", settings.gatewayUrl === `http://127.0.0.1:${state.port}/mcp` && settings.tokenFile === tokenFile("openclaw") && settings.vaultRoot === state.vault],
          ["fresh installations start with hints off", settings.hint === false],
          ["openclaw.json never holds the token", !JSON.stringify(config).includes(tokenOf("openclaw"))],
          ["the stand-in was asked for plugin and config commands only", verbs.includes("plugins install") && verbs.includes("plugins enable") && verbs.every((verb) => ["plugins inspect", "plugins install", "plugins enable", "config set", "config get"].includes(verb))],
          ["no argument of any command carried the token", !calls("openclaw").some((row) => row.some((arg) => arg.includes(tokenOf("openclaw"))))],
        ],
      };
    },
    hermes: () => {
      const yaml = read(path.join(layout.hermesHome, "config.yaml"));
      const envText = hermesEnv();
      const verbs = calls("hermes").map((row) => row.slice(0, 2).join(" "));
      return {
        observed: { config_yaml: yaml, calls: calls("hermes") },
        checks: [
          ["config.yaml registers the gateway on this run's port", yaml.includes(`http://127.0.0.1:${state.port}/mcp`)],
          ["the header is a template Hermes expands, not the token", yaml.includes("Bearer ${MCP_THEANGRY_SKILLS_API_KEY}") && !yaml.includes(tokenOf("hermes"))],
          ["the token is in .env (0600)", /^MCP_THEANGRY_SKILLS_API_KEY=[0-9a-f]{64}$/m.test(envText) && (fs.statSync(path.join(layout.hermesHome, ".env")).mode & 0o777) === 0o600],
          ["the router skill is in Hermes's skills folder", exists(path.join(layout.hermesHome, "skills", "theangry-skills-router", "SKILL.md"))],
          ["`hermes mcp` was never used", !verbs.some((verb) => verb.startsWith("mcp"))],
        ],
      };
    },
  };

  for (const host of hosts) {
    await rec.step(`${host}-preview`, `v2 gateway install --target ${host}`, async () => {
      const harnessesBefore = harnessesOf(host).length;
      const r = gateway("install", host);
      return {
        input: r.command,
        output: { ...r, json: { ...r.json, skill_md: "(omitted)", hook_script: "(omitted)" }, calls: host === "openclaw" || host === "hermes" ? calls(host) : undefined },
        checks: [
          ["preview, nothing_changed, exit 0", r.exit === 0 && r.json?.status === "preview" && r.json?.reason === "nothing_changed"],
          ["it lists the changes it would make", (r.json?.changes ?? []).length >= 4],
          ["no token appears in the preview", !hexToken.test(r.stdout)],
          ["no host folder, receipt or harness was created", !exists(homeOf(host)) && !exists(receiptFile(host)) && harnessesOf(host).length === harnessesBefore],
        ],
      };
    });

    await rec.step(`${host}-apply`, `v2 gateway install --target ${host} --apply`, async () => {
      const r = gateway("install", host, ["--apply"]);
      const token = tokenOf(host);
      const searched = await callTool(state.port, token, "search", { query: "landing page typography" });
      const loaded = await callTool(state.port, token, "load", { handle: searched.result?.candidates?.[0]?.handle });
      const side = hostChecks[host]();
      const receipt = JSON.parse(read(receiptFile(host)) || "{}");
      return {
        input: r.command,
        output: { ...r, json: { ...r.json, skill_md: "(omitted)", hook_script: "(omitted)" }, observed: side.observed, receipt },
        checks: [
          ["installed, exit 0", r.exit === 0 && r.json?.status === "ok" && r.json?.reason === "installed"],
          ["the token is never printed", token !== "" && !r.stdout.includes(token)],
          ["a harness for this host was enrolled in the run's gateway", harnessesOf(host).some((row) => row.host === host && row.mode === "owner_vault")],
          ["the host's own token loads verify-landing-typography from the running gateway", loaded.result?.status === "ok" && (loaded.result?.body ?? "").includes("CANARY-BODY-landing-7f3a")],
          ["the receipt says installed for this target and holds no token", receipt.state === "installed" && receipt.target === host && !JSON.stringify(receipt).includes(token)],
          ...side.checks,
        ],
      };
    });

    await rec.step(`${host}-second-install-refused`, `v2 gateway install --target ${host} --apply (again)`, async () => {
      const r = gateway("install", host, ["--apply"]);
      return {
        input: r.command,
        output: { ...r, json: { ...r.json, skill_md: "(omitted)", hook_script: "(omitted)" } },
        checks: [["refused: not ok, exit non-zero", r.json?.status !== "ok" && r.exit !== 0], ["the reason is already_installed", r.json?.reason === "already_installed"], ["still exactly one harness for this host", harnessesOf(host).length === 1]],
      };
    });

    await rec.step(`${host}-uninstall`, `v2 gateway uninstall --target ${host}`, async () => {
      const token = tokenOf(host);
      const r = gateway("uninstall", host);
      const after = await callTool(state.port, token, "search", { query: "landing page typography" });
      return {
        input: r.command,
        output: { ...r, files_left: filesUnder(homeOf(host)), token_after_uninstall: after.http },
        checks: [
          ["uninstalled, exit 0", r.exit === 0 && r.json?.status === "ok" && r.json?.reason === "uninstalled"],
          ["the receipt and the token file are gone", !exists(receiptFile(host)) && !exists(tokenFile(host))],
          ["it removed the harness it enrolled", (r.json?.removed ?? []).includes("harness") && harnessesOf(host).length === 0],
          ["the revoked token is refused by the running gateway (401)", after.http === 401],
          ["nothing of the router is left in the host's folder", !filesUnder(homeOf(host)).some((file) => file.includes("theangry-skills") && !file.endsWith(".bak"))],
        ],
      };
    });
  }
  return rec.finish();
}

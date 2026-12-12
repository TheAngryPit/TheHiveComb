import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { callTool, childEnv, cliJs, exists, freePort, isolatedPath, launchdJobState, ownerOnly, portAnswers, realHome, recorder, repoRoot, saveState, stopInitGateway } from "../lib/core.mjs";

const field = (value, ...keys) => keys.reduce((current, key) => (current !== null && typeof current === "object" ? current[key] : undefined), value);

export default async function run(state) {
  const rec = recorder(state, "init");
  const base = path.join(state.run_dir, "init");
  fs.rmSync(base, { recursive: true, force: true });
  const machine = {
    base,
    home: path.join(base, "home"),
    claudeConfig: path.join(base, "home", ".claude"),
    codexHome: path.join(base, "home", ".codex"),
    gateway: path.join(base, "home", ".theangryskills", "gateway"),
    agents: path.join(base, "home", "Library", "LaunchAgents"),
    port: await freePort(),
    label: `com.thehivecomb.verify.${state.id}`,
  };
  for (const dir of [machine.base, machine.home, machine.claudeConfig, machine.codexHome]) fs.mkdirSync(dir, { recursive: true, mode: ownerOnly });
  state.labels = [...new Set([...(state.labels ?? []), machine.label])];
  state.init_gateways = [...(state.init_gateways ?? []).filter((row) => row.dir !== machine.gateway), { dir: machine.gateway, port: machine.port }];
  saveState(state);
  const env = { ...childEnv(state.run_dir), HOME: machine.home, PATH: isolatedPath(state.run_dir) };
  const hostFlags = ["--claude-bin", path.join(state.bin_dir, "claude"), "--claude-config-dir", machine.claudeConfig, "--codex-bin", path.join(state.bin_dir, "codex"), "--codex-home", machine.codexHome];
  const init = (extra = [], { json = true, gateway = machine.gateway, port = machine.port, flags = hostFlags } = {}) => {
    const args = ["init", "--gateway-dir", gateway, "--port", String(port), "--label", machine.label, "--launch-agents-dir", machine.agents, ...flags, ...extra, ...(json ? ["--json"] : [])];
    const child = spawnSync(process.execPath, [cliJs, ...args], { cwd: machine.base, encoding: "utf8", timeout: 60_000, env });
    let body = null;
    try {
      body = JSON.parse(child.stdout);
    } catch {
      body = null;
    }
    return { command: `thehivecomb ${args.join(" ")}`, exit: child.status, stdout: child.stdout, stderr: child.stderr, body };
  };
  const adopt = (gateway, port) => {
    state.init_gateways = [...state.init_gateways.filter((row) => row.dir !== gateway), { dir: gateway, port }];
    const pidFile = path.join(gateway, "init-gateway.pid");
    if (exists(pidFile)) state.init_pids = [...new Set([...(state.init_pids ?? []), Number(fs.readFileSync(pidFile, "utf8"))])];
    saveState(state);
  };
  const tokenOf = (gateway, host) => fs.readFileSync(path.join(gateway, "installs", `${host}.token`), "utf8").trim();

  await rec.step("dry-run-writes-nothing", "thehivecomb init --dry-run --json", async () => {
    const r = init(["--dry-run"]);
    const body = r.body;
    return {
      input: r.command,
      output: r,
      checks: [
        ["exit 0 and status preview", r.exit === 0 && body?.status === "preview"],
        ["the plan says it would make a sample vault, and made none", /sample vault/.test(String(field(body, "vault", "plan"))) && field(body, "vault", "created") === false],
        ["the gateway would start", field(body, "gateway", "mode") === "would_start"],
        ["the sample lookup is planned without loading a skill", field(body, "check", "status") === "skipped" && field(body, "check", "query") === "meeting checklist"],
        ["Claude Code would be connected", field(body, "hosts", "claude", "status") === "would_connect"],
        ["no gateway folder, vault or login agent exists", !exists(path.join(machine.home, ".theangryskills")) && !exists(machine.agents)],
        ["Claude Code's config folder is untouched", fs.readdirSync(machine.claudeConfig).length === 0],
        ["no gateway answers on the port", !(await portAnswers(machine.port))],
      ],
    };
  });

  let first = null;
  await rec.step("fresh-init", "thehivecomb init --json (a clean machine)", async () => {
    const r = init();
    first = r.body;
    adopt(machine.gateway, machine.port);
    const vault = String(field(r.body, "vault", "root"));
    const openclaw = field(r.body, "hosts", "openclaw");
    const hermes = field(r.body, "hosts", "hermes");
    return {
      input: r.command,
      output: { exit: r.exit, stderr: r.stderr, body: r.body, gateway_dir: fs.readdirSync(machine.gateway) },
      checks: [
        ["exit 0 and status ok, reason ready", r.exit === 0 && r.body?.status === "ok" && r.body?.reason === "ready"],
        ["the sample vault was created with meeting-checklist", field(r.body, "vault", "created") === true && exists(path.join(vault, "meeting-checklist", "SKILL.md"))],
        ["the sample vault sits next to the gateway folder, not in any account folder", path.dirname(vault) === path.dirname(machine.gateway)],
        ["launchd refused, so the gateway runs in the background", field(r.body, "gateway", "mode") === "background" && /v2 gateway serve --gateway-dir/.test(String(field(r.body, "gateway", "note")))],
        ["the gateway keeps answering after init exited", await portAnswers(machine.port)],
        ["Claude Code and Codex are connected", field(r.body, "hosts", "claude", "status") === "connected" && field(r.body, "hosts", "codex", "status") === "connected"],
        ["the check searched and loaded meeting-checklist", field(r.body, "check", "status") === "ok" && field(r.body, "check", "loaded") === "meeting-checklist"],
        ["OpenClaw is found on PATH and left unchanged, with the command to connect it", openclaw?.status === "found_not_changed" && openclaw?.bin === path.join(state.bin_dir, "openclaw") && /--openclaw-bin/.test(String(openclaw?.next))],
        ["Hermes is found on PATH and left unchanged, with the command to connect it", hermes?.status === "found_not_changed" && hermes?.bin === path.join(state.bin_dir, "hermes") && /--hermes-bin/.test(String(hermes?.next))],
        ["no OpenClaw or Hermes receipt was written", !exists(path.join(machine.gateway, "installs", "openclaw.json")) && !exists(path.join(machine.gateway, "installs", "hermes.json"))],
        ["no launchd job exists for the label, and no login agent file in the account", launchdJobState(machine.label) === "absent" && !exists(path.join(realHome, "Library", "LaunchAgents", `${machine.label}.plist`))],
      ],
    };
  });

  await rec.step("installed-tokens-load-the-skill", "MCP search + load with each host's own token", async () => {
    const outcome = {};
    for (const host of ["claude", "codex"]) {
      const token = tokenOf(machine.gateway, host);
      const found = await callTool(machine.port, token, "search", { query: "meeting checklist", limit: 3 });
      const handle = found.result?.candidates?.[0]?.handle;
      const loaded = await callTool(machine.port, token, "load", { handle });
      outcome[host] = { found: found.result?.candidates?.map((row) => row.name), loaded: loaded.result?.name, body_has_checkbox_rule: /checkbox/.test(loaded.result?.body ?? "") };
    }
    return {
      input: "search 'meeting checklist' then load the top handle, with installs/claude.token and installs/codex.token",
      output: outcome,
      checks: [
        ["Claude Code's token loads meeting-checklist", outcome.claude.loaded === "meeting-checklist" && outcome.claude.body_has_checkbox_rule],
        ["Codex's token loads meeting-checklist", outcome.codex.loaded === "meeting-checklist" && outcome.codex.body_has_checkbox_rule],
      ],
    };
  });

  await rec.step("host-side-effects", "files the stand-in hosts hold", async () => {
    const skillsDir = path.join(machine.claudeConfig, "skills");
    const plugins = exists(skillsDir) ? fs.readdirSync(skillsDir) : [];
    const codexToml = exists(path.join(machine.codexHome, "config.toml")) ? fs.readFileSync(path.join(machine.codexHome, "config.toml"), "utf8") : "";
    const receipts = Object.fromEntries(["claude", "codex"].map((host) => [host, JSON.parse(fs.readFileSync(path.join(machine.gateway, "installs", `${host}.json`), "utf8"))]));
    const text = JSON.stringify(receipts);
    return {
      input: "list Claude's skills folder, read Codex's config.toml and both receipts",
      output: { claude_skills: plugins, codex_config_toml: codexToml, receipts },
      checks: [
        ["Claude Code's skills folder got the router plugin", plugins.length === 1 && exists(path.join(skillsDir, plugins[0], "SKILL.md"))],
        ["Codex's config.toml has the theangry-skills table pointing at this port", codexToml.includes("[mcp_servers.theangry-skills]") && codexToml.includes(`http://127.0.0.1:${machine.port}/mcp`)],
        ["both receipts say installed", receipts.claude.state === "installed" && receipts.codex.state === "installed"],
        ["receipts hold a hash of the token, never the token", !text.includes(tokenOf(machine.gateway, "claude")) && !text.includes(tokenOf(machine.gateway, "codex"))],
        ["the temporary init-check harness was revoked", !fs.readdirSync(path.join(machine.gateway, "harnesses")).some((name) => fs.readFileSync(path.join(machine.gateway, "harnesses", name), "utf8").includes('"host":"init-check"'))],
      ],
    };
  });

  await rec.step("second-run-changes-nothing", "thehivecomb init (twice more: plain text, then JSON)", async () => {
    const plain = init([], { json: false });
    const third = init();
    return {
      input: `${plain.command} ; ${third.command}`,
      output: { plain, third: third.body },
      checks: [
        ["the plain-text summary exits 0 and is not JSON", plain.exit === 0 && !plain.stdout.startsWith("{")],
        ["it says the gateway is already running and both hosts already connected", /already running/i.test(plain.stdout) && /Claude Code\s+already connected/.test(plain.stdout) && /Codex\s+already connected/.test(plain.stdout)],
        ["it still proves meeting-checklist loads", plain.stdout.includes("meeting-checklist")],
        ["JSON: same vault, not created again", field(third.body, "vault", "root") === field(first, "vault", "root") && field(third.body, "vault", "created") === false],
        ["JSON: gateway already_running, hosts already_connected", field(third.body, "gateway", "mode") === "already_running" && field(third.body, "hosts", "claude", "status") === "already_connected" && field(third.body, "hosts", "codex", "status") === "already_connected"],
        ["JSON: the check still loads meeting-checklist", field(third.body, "check", "loaded") === "meeting-checklist"],
      ],
    };
  });

  const second = { gateway: path.join(machine.base, "second", ".theangryskills", "gateway"), port: await freePort(), vault: path.join(machine.base, "my vault") };
  fs.mkdirSync(path.join(second.vault, "alpha-design"), { recursive: true });
  fs.writeFileSync(path.join(second.vault, "alpha-design", "SKILL.md"), "---\nname: alpha-design\ndescription: Polish landing page typography and layout\n---\n# alpha-design\n");
  await rec.step("own-vault-without-a-host", "thehivecomb init --vault-root <dir> --hosts none", async () => {
    const r = init(["--vault-root", second.vault, "--hosts", "none"], { gateway: second.gateway, port: second.port });
    adopt(second.gateway, second.port);
    return {
      input: r.command,
      output: r,
      checks: [
        ["exit 1 with reason no_host_connected", r.exit === 1 && r.body?.reason === "no_host_connected"],
        ["it uses the vault it was given", field(r.body, "vault", "root") === second.vault],
        ["the check still loads a skill from that vault", field(r.body, "check", "loaded") === "alpha-design"],
        ["no sample vault was made", !exists(path.join(path.dirname(second.gateway), "sample-vault"))],
        ["Claude Code's config folder is untouched by this run", !exists(path.join(machine.base, "second", ".claude"))],
      ],
    };
  });

  await rec.step("missing-vault-starts-nothing", "thehivecomb init --vault-root <missing>", async () => {
    const third = { gateway: path.join(machine.base, "third", ".theangryskills", "gateway"), port: await freePort() };
    const r = init(["--vault-root", path.join(machine.base, "no such vault")], { gateway: third.gateway, port: third.port });
    return {
      input: r.command,
      output: r,
      checks: [
        ["exit 1, status failed, reason vault_root_not_found", r.exit === 1 && r.body?.status === "failed" && r.body?.reason === "vault_root_not_found"],
        ["no gateway started and no gateway folder was made", !(await portAnswers(third.port)) && !exists(third.gateway)],
      ],
    };
  });

  await rec.step("stops-what-it-started", "kill the init gateways by their pid files", async () => {
    const stopped = [];
    for (const gateway of state.init_gateways) stopped.push({ dir: gateway.dir, ...(await stopInitGateway(gateway)) });
    return {
      input: "SIGTERM each init-gateway.pid whose command line carries its own gateway dir",
      output: stopped,
      checks: [
        ["both init gateways were running and are now stopped", stopped.filter((row) => row.stopped).length === 2],
        ["their ports no longer answer", !(await portAnswers(machine.port)) && !(await portAnswers(second.port))],
        ["no launchd job and no login agent file exists for the label", launchdJobState(machine.label) === "absent" && !exists(path.join(realHome, "Library", "LaunchAgents", `${machine.label}.plist`))],
        ["the compiled CLI under test is this checkout's", exists(path.join(repoRoot, "dist/src/init.js"))],
      ],
    };
  });
  return rec.finish();
}

import fs from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
process.umask(0o077);
const { values: opts } = parseArgs({
  options: {
    work: { type: "string" },
    baseline: { type: "string" },
    mode: { type: "string" },
    hub: { type: "boolean" },
  },
});
assert.ok(opts.work && opts.mode);
const b = path.resolve(opts.work);
for (const line of fs
  .readFileSync(b + "/panel/manifest.sha256", "utf8")
  .trim()
  .split("\n")) {
  const [hex, rel] = line.split("  ");
  assert.match(rel, /^panel\/(?:vault\/[a-z0-9-]+\/SKILL\.md|(?:tasks|skills)\.json)$/);
  assert.equal(
    createHash("sha256")
      .update(fs.readFileSync(path.join(b, rel)))
      .digest("hex"),
    hex,
  );
}
const panel = b + "/panel",
  load = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const tasks = load(panel + "/tasks.json");
const mode = opts.mode,
  fromHub = opts.hub;
assert.ok(["old", "off", "rust", "equal", "rosetta"].includes(mode));
delete process.env.THEHIVECOMB_ROSETTA_LOCALES;
const root = fromHub ? b + "/host-tests/clawhub-vault" : panel + "/vault";
const prefix = ["old", "equal"].includes(mode)
  ? path.resolve(opts.baseline, "src")
  : path.resolve(import.meta.dirname, "../../dist/src");
process.env.THEHIVECOMB_ROSETTA = ["rust", "rosetta"].includes(mode) ? "1" : "0";
const { startGateway } = await import(prefix + "/gateway/server.js");
const { OwnerVault } = await import(prefix + "/vault/skills.js");
const { writeTerms, readTerms } = await import(prefix + "/vault/terms.js");
const vault = new OwnerVault(root);
await vault.refresh(true);
assert.equal(vault.count(), 227);
assert.ok(vault.scanComplete());
const verified = new Map(vault.all().map((s) => [s.name, s.body.toString()]));
for (const [name, text] of verified) {
  assert.match(name, /^[a-z0-9-]+$/);
  assert.equal(text, fs.readFileSync(path.join(panel, "vault", name, "SKILL.md"), "utf8"));
}
const out = {};
let data;
if (["equal", "rosetta"].includes(mode)) {
  data = load(b + "/indexer/terms.json");
  assert.ok(vault.all().every((s) => Array.isArray(data[s.name]) && data[s.name].length));
}
for (const host of fromHub ? ["openclaw"] : ["hermes", "codex", "openclaw", "claude"]) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "trial-")),
    dir = temp + "/state",
    home = temp + "/home";
  fs.mkdirSync(home);
  const cli = (args) =>
    JSON.parse(
      execFileSync(process.execPath, [prefix + "/cli.js", "v2", "gateway", ...args, "--gateway-dir", dir, "--json"], {
        env: { HOME: home, PATH: process.env.PATH },
        encoding: "utf8",
      }),
    );
  let gw, r;
  try {
    r = cli(["enroll", "--mode", "owner-vault", "--host", host, "--vault-root", root]);
    assert.ok(r.token);
    if (data) {
      const terms = new Map(
        vault
          .all()
          .filter((s) => data[s.name]?.length)
          .map((s) => [s.hash, { terms: data[s.name], model: "gpt-6-luna", at: Date.now() }]),
      );
      await writeTerms(dir, terms);
      assert.equal((await readTerms(dir)).size, terms.size);
      console.log("Indexed", terms.size);
    }
    gw = await startGateway({ gatewayDir: dir, port: 0 });
    let id = 0;
    const rpc = async (name, args, except = []) => {
      const response = await fetch("http://127.0.0.1:" + gw.port + "/mcp", {
        method: "POST",
        headers: { Authorization: "Bearer " + r.token, "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++id,
          method: "tools/call",
          params: {
            name,
            arguments: args,
            _meta: { "theangryskills/view": { agent: "isolated", model_invocable: true, except } },
          },
        }),
      });
      assert.equal(response.status, 200);
      const row = (await response.json()).result.structuredContent;
      assert.notEqual(row.scan_complete, false);
      return row;
    };
    let pluginTools;
    if (host === "openclaw") {
      const tokenFile = path.join(temp, "fixture.token");
      fs.writeFileSync(tokenFile, r.token, { mode: 0o600, flag: "wx" });
      const plugin = (await import("../../integrations/openclaw/index.js")).default;
      plugin.register({
        config: {},
        pluginConfig: { gatewayUrl: "http://127.0.0.1:" + gw.port + "/mcp", tokenFile, vaultRoot: root, hint: false },
        runtime: { skills: { recordUsed: () => true } },
        logger: { warn() {}, info() {} },
        registerTool(factory) {
          pluginTools = Object.fromEntries(factory({ agentId: "isolated" }).map((t) => [t.name, t]));
        },
        on() {},
      });
      assert.ok(pluginTools.vault_search && pluginTools.vault_load);
    }
    const rows = [];
    for (const [, query] of tasks) {
      const t = performance.now();
      const res = await rpc("search", { query, limit: 3 });
      const elapsed = performance.now() - t;
      assert.equal(res.status, "ok");
      assert.equal(res.total_skills, 227);
      const names = res.candidates.map((c) => c.name);
      if (pluginTools) {
        const response = await pluginTools.vault_search.execute(String(id), { query, limit: 3 });
        assert.deepEqual(
          response.details.candidates.slice(0, 3).map((c) => c.name),
          names,
        );
      }
      rows.push({ names, preload: null, ms: elapsed });
    }
    for (const {
      names: [name],
    } of rows)
      if (name) {
        const read = await rpc("load", { name });
        assert.equal(read.status, "ok");
        assert.equal(read.body, verified.get(name));
        if (pluginTools) {
          const loaded = await pluginTools.vault_load.execute(String(id), { name });
          assert.equal(loaded.details.body, read.body);
        }
        assert.equal((await rpc("load", { name }, [name])).status, "not_found");
      }
    out[host] = rows;
    console.log(host, rows.length, id);
  } finally {
    await gw?.close();
    if (r?.token) assert.equal(cli(["revoke", "--harness-id", r.harness_id]).status, "ok");
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
fs.writeFileSync(b + "/" + mode + (fromHub ? "-hub" : "") + ".json", JSON.stringify(out), { flag: "wx" });

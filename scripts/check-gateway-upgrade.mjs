import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposableSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const [previous, candidate] = process.argv.slice(2);
assert(previous && candidate, "Pass the previous and candidate bin/thehivecomb executables");
const old = realpathSync(previous);
const next = realpathSync(candidate);
assert.notEqual(old, next);
using home = mkdtempDisposableSync(path.join(os.tmpdir(), "comb-upgrade-"));
const gateway = path.join(home.path, "gateway");
const env = { HOME: home.path, TMPDIR: home.path, PATH: process.env.PATH };
const vault = path.join(home.path, "vault");
const skill = path.join(vault, "upgrade-check", "SKILL.md");
const body = "---\nname: upgrade-check\ndescription: Check an upgrade.\n---\nReturn UPGRADE-OK.\n";
mkdirSync(path.dirname(skill), { recursive: true });
writeFileSync(skill, body);
const args = (op, ...flags) => ["v2", "gateway", op, "--gateway-dir", gateway, "--json", ...flags];
function cli(bin, ...params) {
  const result = spawnSync(bin, args(...params), { cwd: home.path, env, encoding: "utf8", timeout: 15000 });
  if (result.error) throw result.error;
  const reply = JSON.parse(result.stdout);
  assert.equal(result.status, 0, reply.reason);
  return reply;
}
const { token, harness_id } = cli(old, "enroll", "--host", "openclaw", "--vault-root", vault);
assert(token && harness_id);
const tokenFile = path.join(home.path, "openclaw.token");
writeFileSync(tokenFile, token, { mode: 0o600 });
const pluginFile = path.resolve(path.dirname(old), "../integrations/openclaw/index.js");
const { default: plugin } = await import(pathToFileURL(pluginFile).href);

async function load(bin) {
  const child = spawn(bin, args("serve", "--port", "0"), { cwd: home.path, env, timeout: 20000, stdio: ["ignore", "pipe", "inherit"] });
  const exit = once(child, "exit");
  try {
    const lines = createInterface({ input: child.stdout });
    const first = await lines[Symbol.asyncIterator]().next();
    assert(!first.done, "Gateway exited before listening");
    const { port } = JSON.parse(first.value);
    assert(Number.isInteger(port) && port > 0);
    let loadTool;
    plugin.register({
      config: {},
      pluginConfig: { gatewayUrl: `http://127.0.0.1:${port}/mcp`, tokenFile, hint: false },
      registerTool(factory) {
        loadTool = factory({ agentId: "tester" }).find(tool => tool.name === "vault_load");
      },
      on() {},
    });
    const answer = await loadTool.execute("check-load", { name: "upgrade-check" });
    assert.equal(answer.details.body, body);
  } finally {
    child.kill("SIGTERM");
    const [code] = await exit;
    assert.equal(code, 0, "Gateway did not shut down cleanly");
  }
}

for (const [i, bin] of [old, next, old, next].entries()) {
  if (i > 0) assert.equal(cli(bin, "usage", "--action", "summary").rows[0].loads, i);
  await load(bin);
  const summary = cli(bin, "usage", "--action", "summary");
  assert.equal(summary.reason, "usage_summarized");
  assert.equal(summary.rows.length, 1);
  assert.equal(summary.rows[0].loads, i + 1);
  assert.deepEqual(cli(bin, "list").harnesses.map(h => h.id), [harness_id]);
  assert.equal(readFileSync(skill, "utf8"), body);
  const db = new DatabaseSync(path.join(gateway, "usage.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  } finally {
    db.close();
  }
  console.log(bin === old ? "previous" : "candidate", "loads", i + 1);
}

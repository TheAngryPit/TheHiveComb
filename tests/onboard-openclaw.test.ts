import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openclawCatalog } from "../src/inventory/onboard-openclaw.js";

async function fake(t: test.TestContext, output: string, exit = 0) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "comb-openclaw-catalog-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "openclaw");
  await writeFile(bin, `#!/bin/sh\n[ "$1 $2 $3 $4 $5" = 'skills list --agent dev --json' ] || exit 9\nprintf '%s' '${output.replaceAll("'", "'\\''")}'\nexit ${exit}\n`, { mode: 0o700 });
  return bin;
}

const ready = { eligible: true, disabled: false, blockedByAllowlist: false, blockedByAgentFilter: false, modelVisible: true };

test("uses the requested agent and respects both eligibility and agent visibility", async t => {
  const bin = await fake(t, JSON.stringify({ skills: [
    { name: "ready", ...ready },
    { name: "filtered", ...ready, blockedByAgentFilter: true },
    { name: "requirements", ...ready, eligible: false },
    { name: "disabled", ...ready, disabled: true },
    { name: "allowlist", ...ready, blockedByAllowlist: true },
    { name: "hidden", ...ready, modelVisible: false },
    { name: "unknown", eligible: true }
  ] }));
  assert.deepEqual(await openclawCatalog("dev", bin), { agent: "dev", skills: [
    { name: "ready", status: "eligible" },
    ...["filtered", "requirements", "disabled", "allowlist", "hidden"].map(name => ({ name, status: "blocked" })),
    { name: "unknown", status: "listed" }
  ] });
});

test("fails closed on unavailable, unknown agent, malformed and ambiguous catalogs", async t => {
  const cases = ["no JSON", '{"ok":false}', '{"skills":[{"name":"x","eligible":"yes"}]}', '{"skills":[{"name":"x"},{"name":"x"}]}'];
  for (const output of cases) await assert.rejects(openclawCatalog("dev", await fake(t, output)), /openclaw_catalog_invalid/);
  await assert.rejects(openclawCatalog("dev", await fake(t, '{}', 1)), /openclaw_catalog_unavailable/);
  await assert.rejects(openclawCatalog("../dev", "unused"), /openclaw_agent_invalid/);
});

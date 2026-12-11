import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { loadHost } from "./hosts.mjs";

async function withWorld(name, scenario, check) {
  const host = await loadHost(name);
  const world = host.make(scenario);
  try {
    await check(world, () => host.snapshot(world).configProblem);
  } finally {
    fs.rmSync(world.root, { recursive: true, force: true });
  }
}

test("a missing pre-existing Claude config is a preservation failure", async () => {
  await withWorld("claude", "existing-config", (world, problem) => {
    assert.equal(problem(), null);
    fs.unlinkSync(world.config);
    assert.match(problem(), /existing claude config disappeared/);
  });
});

test("Codex distinguishes corrupted existing configuration from empty new residue", async () => {
  await withWorld("codex", "existing-config-and-hooks", (world, problem) => {
    assert.equal(problem(), null);
    fs.writeFileSync(world.config, "");
    assert.match(problem(), /byte-for-byte/);
    fs.unlinkSync(world.config);
    assert.match(problem(), /byte-for-byte/);
  });
  await withWorld("codex", "nothing-yet", (world, problem) => {
    assert.equal(problem(), null);
    fs.writeFileSync(world.config, "");
    assert.equal(problem(), "a new empty codex config.toml was left in nothing-yet");
    fs.writeFileSync(world.config, 'model = "synthetic"\n');
    assert.match(problem(), /byte-for-byte/);
  });
});

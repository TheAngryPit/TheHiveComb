import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexVault } from "../src/gateway/index-command.js";
import { providers } from "../src/vault/model-runners.js";
import { OwnerVault } from "../src/vault/skills.js";
import { readTerms, termsPath, writeTerms } from "../src/vault/terms.js";

test("index refreshes the store under lock after overlapping preflights", async (t) => {
  const priorRosetta = process.env.THEHIVECOMB_ROSETTA;
  process.env.THEHIVECOMB_ROSETTA = "0";
  const dir = await mkdtemp(join(tmpdir(), "comb-index-race-"));
  const gatewayDir = join(dir, "gateway");
  await mkdir(gatewayDir, { mode: 0o700 });
  const originalRefresh = OwnerVault.prototype.refresh;
  let creates = 0;
  let calls = 0;
  providers.fixtureIndexRace = { id: "fixtureIndexRace", description: "local fixture", implemented: true, defaultModel: "fixture", create: async () => {
    creates++;
    return { provider: "fixtureIndexRace", model: "fixture", run: async (text) => {
      calls++;
      const pairs = [...text.matchAll(/"id":"(\w+)","name":"([^"]+)"/g)];
      return JSON.stringify(Object.fromEntries(pairs.map(([, id]) => [id, [id === "c1" ? "merge" : id === "c2" ? "iphone" : "fixture terms"]])));
    } };
  } };
  t.after(async () => { if (priorRosetta === undefined) delete process.env.THEHIVECOMB_ROSETTA; else process.env.THEHIVECOMB_ROSETTA = priorRosetta; OwnerVault.prototype.refresh = originalRefresh; delete providers.fixtureIndexRace; await rm(dir, { recursive: true, force: true }); });
  async function options(root: string, names: string[]) {
    const vaultRoot = join(dir, root);
    for (const name of names) {
      await mkdir(join(vaultRoot, name), { recursive: true });
      await writeFile(join(vaultRoot, name, "SKILL.md"), `---\nname: ${name}\ndescription: Check ${name} fixture.\n---\nMock only.\n`);
    }
    return { gatewayDir, vaultRoot, provider: "fixtureIndexRace", model: null, batchSize: 1, maxCalls: 10, providerBin: null };
  }
  async function overlap(lateNames: string[], winnerNames: string[], label: string) {
    const late = await options(`${label}-late`, lateNames);
    const winner = await options(`${label}-winner`, winnerNames);
    const before = calls;
    let winnerKeys: string[] = [];
    OwnerVault.prototype.refresh = async function (...args) {
      OwnerVault.prototype.refresh = originalRefresh;
      const result = await indexVault(winner, true);
      assert.equal(result.status, "ok");
      winnerKeys = [...(await readTerms(gatewayDir)).keys()];
      return originalRefresh.apply(this, args);
    };
    const result = await indexVault(late, true);
    const store = await readTerms(gatewayDir);
    assert.ok(winnerKeys.every(key => store.has(key)));
    return { result, calls: calls - before, size: store.size };
  }
  const full = await overlap(["alpha"], ["alpha", "beta"], "full");
  assert.equal(full.calls, 2);
  assert.equal(full.result.reason, "nothing_to_index");
  assert.equal(full.result.to_index, 0);
  assert.equal(full.result.already_indexed, 1);
  assert.equal(full.result.calls, 0);
  assert.equal(full.size, 2);
  const partial = await overlap(["gamma", "delta", "eta"], ["gamma", "epsilon"], "partial");
  assert.equal(partial.calls, 4);
  assert.equal(partial.result.indexed, 2);
  assert.equal(partial.result.to_index, 2);
  assert.equal(partial.result.already_indexed, 1);
  assert.equal(partial.size, 6);
  const changed = await options("changed", ["theta"]);
  assert.equal((await indexVault(changed, true)).status, "ok");
  await options("changed", ["iota"]);
  const beforeChangedCreates = creates;
  OwnerVault.prototype.refresh = async function (...args) {
    OwnerVault.prototype.refresh = originalRefresh;
    await writeTerms(gatewayDir, new Map());
    return originalRefresh.apply(this, args);
  };
  const changedResult = await indexVault(changed, true);
  assert.equal(changedResult.reason, "terms_store_changed");
  assert.equal(creates, beforeChangedCreates);
  await assert.rejects(access(join(gatewayDir, "search-terms.lock")), { code: "ENOENT" });
  assert.equal((await indexVault(changed, true)).indexed, 2);
  const unreadable = await options("unreadable", ["zeta"]);
  const beforeCreates = creates;
  OwnerVault.prototype.refresh = async function (...args) {
    OwnerVault.prototype.refresh = originalRefresh;
    await writeFile(termsPath(gatewayDir), "invalid", { mode: 0o600 });
    return originalRefresh.apply(this, args);
  };
  const failed = await indexVault(unreadable, true);
  assert.equal(failed.reason, "terms_store_unreadable");
  assert.equal(creates, beforeCreates);
  await assert.rejects(access(join(gatewayDir, "search-terms.lock")), { code: "ENOENT" });
});

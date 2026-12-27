import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { OwnerVault } from "../src/vault/skills.js";
import { writeTerms } from "../src/vault/terms.js";
import { writePreloadConfig } from "../src/gateway/preload.js";
import { viewKey, withGateway } from "./fixtures/preload-env.js";

test("OpenClaw can select a translated skill beyond the lexical shortlist, then lose access before loading", async t => {
  const prior = process.env.THEHIVECOMB_ROSETTA;
  process.env.THEHIVECOMB_ROSETTA = "1";
  t.after(() => {
    if (prior === undefined) delete process.env.THEHIVECOMB_ROSETTA;
    else process.env.THEHIVECOMB_ROSETTA = prior;
  });
  await withGateway({
    answer: { pick: "alpha-design" },
    preload: true,
    before: async ({ vault }) => {
      for (let i = 0; i < 200; i++) {
        const name = "delivery-" + i;
        await mkdir(join(vault, name));
        await writeFile(join(vault, name, "SKILL.md"), `---\nname: ${name}\ndescription: Check parcel status.\n---\n`);
      }
    },
  }, async env => {
    const vault = new OwnerVault(env.vault);
    await vault.refresh(true);
    const target = vault.all().find(skill => skill.name === "alpha-design");
    assert.ok(target);
    await writeTerms(env.gatewayDir, new Map([[target.hash, { terms: ["lesbarkeit verbessern"], at: Date.now(), model: "fixture" }]]));
    await writePreloadConfig(env.gatewayDir, { keyFile: env.keyFile, baseUrl: env.model.url, progressive: true, shortlist: true });
    const selection = await env.hint({ message: "Lesbarkeit verbessern", preload: "only", selection_only: true }, "openclaw");
    assert.equal(selection.skill, target.name);
    assert.equal(selection.text, null);
    assert.equal(typeof selection.handle, "string");
    assert.equal(env.model.seen.length, 1);
    const hidden = { [viewKey]: { agent: "limited", except: [target.name] } };
    const load = await env.call("tools/call", { name: "load", arguments: { handle: selection.handle }, _meta: hidden }, "openclaw");
    assert.equal(load.json.result.structuredContent.status, "not_found");
    await env.hint({ message: "Lesbarkeit verbessern", preload: "only", selection_only: true, _meta: hidden }, "openclaw");
    assert.equal(env.model.seen.length, 1);
  });
});

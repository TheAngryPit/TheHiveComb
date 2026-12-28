import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createFixture, rpc, view } from "./fixture.mjs";

using f = createFixture();
const folders = [];
let identity;
for (let i = 0; i < 132; i++) {
  const folder = "folder-" + i;
  folders.push(folder);
  const name = i % 3 === 0 ? "shared-name" : "skill-" + i;
  const skill = f.add(name, "Synthetic skill.", "Procedure " + i,
    (i % 5 === 0 ? "disable-model-invocation: true\n" : "") +
    (i % 7 === 0 ? "user-invocable: false\n" : ""), folder);
  if (i === 64) identity = createHash("sha256").update(skill.body).digest("hex");
}
const baseline = await f.instance("blood", "baseline");
const indexed = await f.instance("blood", "indexed");
const apps = [baseline, indexed];
await baseline.start();
await indexed.start({ THEHIVECOMB_VISIBILITY_BITMAP: "1" });
try {
  const only = ["shared-name", "folder-64", "skill-131", "missing"];
  const views = [
    { only },
    { only, except: ["folder-3", "skill-131"] },
    { only, model_invocable: true },
    { only, user_invocable: true },
    { only, model_invocable: true, user_invocable: true },
    { only: [] },
    { only: [["skill-64", identity]], model_invocable: true },
    { only: [["skill-64", "0".repeat(64)]], model_invocable: true },
    { only: Array(4001).fill("skill-64") },
  ];
  async function library(app, filter, host = "openclaw") {
    const { code, json } = await app.request(rpc("theangryskills/library", {
      _meta: { [view]: { agent: "worker", ...filter } },
    }), { host });
    assert.equal(code, 200);
    assert.equal(json.result.status, "ok");
    return json.result.skills.map(({ name, folder }) => [name, folder]);
  }
  for (const host of ["openclaw", "codex", "claude", "hermes"]) {
    for (const filter of views) {
      assert.deepEqual(await library(indexed, filter, host), await library(baseline, filter, host));
    }
  }
  for (const app of apps) await app.scope(folders.slice(60, 70));
  for (const filter of views) {
    assert.deepEqual(await library(indexed, filter), await library(baseline, filter));
  }
  for (const app of apps) await app.scope(["folder-64"]);
  assert.deepEqual(await library(indexed, { only }), await library(baseline, { only }));
  assert.deepEqual(await library(indexed, { only }), [["skill-64", "folder-64"]]);

  writeFileSync(join(f.vault, "folder-64", "SKILL.md"),
    "---\nname: renamed\ndescription: Updated synthetic skill.\n---\nUpdated procedure.\n");
  await delay(1200);
  assert.deepEqual(await library(indexed, { only: ["renamed"] }), await library(baseline, { only: ["renamed"] }));
  assert.deepEqual(await library(indexed, { only: ["renamed"] }), [["renamed", "folder-64"]]);

  await indexed.revoke("openclaw");
  const denied = await indexed.request(rpc("theangryskills/library", {
    _meta: { [view]: { agent: "worker", only: ["renamed"] } },
  }));
  assert.equal(denied.code, 401);
  assert.deepEqual(await library(baseline, { only: ["renamed"] }), [["renamed", "folder-64"]]);
  console.log("bitmap parity, permissions, four hosts, rename and revocation passed");
} finally {
  await Promise.all(apps.map(app => app.stop()));
}

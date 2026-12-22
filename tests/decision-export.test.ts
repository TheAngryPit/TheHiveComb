import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { cli } from "./fixtures/gateway.js";
import { withGateway, prompt } from "./fixtures/preload-env.js";

const read = (gatewayDir: string) => cli(["usage", "--gateway-dir", gatewayDir, "--action", "decision-inference", "--days", "1"]).body;
test("no opt-in means no decision export", async () => {
  await withGateway({ answer: { pick: "alpha-design" }, preload: true }, async (env) => {
    await env.hint({ message: prompt });
    await env.activations(1);
    assert.equal(read(env.gatewayDir).decisionInference, null);
  });
});
test("the usage CLI emits one privacy-safe estate section with proven provenance and completed deliveries", async () => {
  await withGateway({ decisionOrigin: "test", answer: { pick: "alpha-design" }, preload: true }, async (env) => {
    await env.hint({ message: prompt, session_id: "private-session", origin: "work" });
    await env.activations(1);
    await env.call("theangryskills/hint_record", { action: "quiet", calls: 3, origin: "work", model: "private-model" }, "openclaw");
    await pause(10);
    const snapshot = read(env.gatewayDir).decisionInference;
    assert.equal(snapshot.scope, "comb-only");
    assert.equal(snapshot.coverage, "partial");
    assert.equal(snapshot.billedUsd, null);
    assert.equal(snapshot.httpAttempts, null);
    const claude = snapshot.observations.find((v: { harness: string }) => v.harness === "claude");
    assert.equal(claude.preloadEvaluations, 1);
    assert.equal(claude.breakdown.preload.delivered, 1);
    assert.equal(claude.breakdown.httpAttempts, 1);
    const oc = snapshot.observations.find((v: { harness: string }) => v.harness === "openclaw");
    assert.equal(oc.logicalCalls, 3);
    assert.equal(oc.byOrigin.test.logicalCalls, 3);
    assert.equal(oc.byOrigin.work.logicalCalls, 0);
    assert.equal(oc.breakdown.httpAttempts, null);
    assert.equal(oc.breakdown.observedByOrigin.test.attempts, null);
    assert.equal(oc.breakdown.observedByOrigin.work.input, null);
    const serialized = JSON.stringify(snapshot);
    for (const value of [
      prompt,
      env.ids.claude,
      env.tokens.claude,
      "private-session",
      "private-model",
      "alpha-design",
      env.gatewayDir,
    ])
      assert(!serialized.includes(value));
    assert.equal(env.model.seen.length, 1);
    cli(["usage", "--gateway-dir", env.gatewayDir, "--action", "clear", "--apply"]);
    assert.equal(read(env.gatewayDir).decisionInference, null);
  });
});

test("an unclassified gateway does not trust a test flag or lose reported usage", async () => {
  await withGateway({ decisionOrigin: "unknown", answer: { pick: "alpha-design" }, preload: true }, async (env) => {
    await env.call("theangryskills/hint_record", { action: "quiet", calls: 2, origin: "test" }, "openclaw");
    await env.call("theangryskills/hint_record", { action: "quiet", calls: 0, origin: "work" }, "openclaw");
    await pause(40);
    const [row] = read(env.gatewayDir).decisionInference.observations;
    assert.equal(row.logicalCalls, 2);
    assert.equal(row.byOrigin.unknown.logicalCalls, 2);
    assert.equal(row.byOrigin.test.logicalCalls, 0);
    assert.equal(row.zeroCallRows, 1);
  });
});

test("partial usage retains observed amounts and their coverage without asserting a complete total", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { recordDecision, readDecisions } = await import("../src/gateway/decision-export.js");
  const { measure } = await import("../src/gateway/decision-inference.js");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE skill_activation (host TEXT, activation_source TEXT, at INTEGER, delivered INTEGER)");
    const meter = measure((e) => recordDecision(db, e, "test", 10), "claude", 2, "hint")!;
    meter.count(true, true, 91, 0);
    meter.count(false, false);
    meter.report("unavailable", false, false);
    const report = readDecisions(db, 10, 11)!;
    assert.equal(report.providerInputTokens, null);
    assert.equal(report.httpAttempts, 2);
    const amounts = report.observations[0]!.breakdown.observedByOrigin.test;
    assert.deepEqual(amounts, { attempts: 2, failed: 1, input: 91, inputResponses: 1, output: 0, outputResponses: 1 });
    assert.equal(readDecisions(db, 11, 12), null);
  } finally {
    db.close();
  }
});

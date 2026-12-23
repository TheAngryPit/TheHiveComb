import test from "node:test";
import assert from "node:assert/strict";
import { measure, type DecisionInference } from "../src/gateway/decision-inference.js";
import { evaluateTypeSafe } from "../src/gateway/hint.js";
import { withGateway, prompt } from "./fixtures/preload-env.js";

test("actual decision responses, unavailable usage and network failure stay distinct", async () => {
  const events: DecisionInference[] = [];
  const use = async (send: typeof fetch) => {
    const meter = measure((e) => events.push(e), "claude", 2, "hint")!;
    const out = await evaluateTypeSafe(
      { state: "NEVER-EXPORT", questions: {} },
      {
        key: "PRIVATE",
        model: "test",
        signal: AbortSignal.timeout(1000),
        fetchImpl: send,
        count: meter.count,
      },
    );
    meter.report(out.status === "ok" ? "quiet" : "unavailable", false, true);
  };
  await use(async () => Response.json({ answers: {}, usage: { input_tokens: 701 }, private: "NEVER-EXPORT" }));
  await use(async () => Response.json({ answers: {} }));
  await use(async () => new Response(null, { status: 429 }));
  await use(async () => {
    throw Error("PRIVATE");
  });
  await use(async () => new Response("broken"));
  assert.deepEqual(
    events.map((x) => [x.attempts, x.responses, x.failed, x.inputTokens]),
    [
      [1, 1, 0, 701],
      [1, 1, 0, null],
      [1, 1, 1, null],
      [1, 0, 1, null],
      [1, 1, 1, null],
    ],
  );
  assert.doesNotMatch(JSON.stringify(events), /NEVER-EXPORT|PRIVATE/);
});

test("an authorized gateway reports fallback and native declarations without inventing HTTP or reading prompts into receipts", async () => {
  const events: DecisionInference[] = [];
  await withGateway(
    { answer: { pick: "alpha-design", anyFits: 0.02 }, preload: true, observe: (e) => events.push(e) },
    async (env) => {
      await env.hint({ message: prompt });
      await env.hint({ message: "/alpha-design" });
      await env.call("theangryskills/hint_record", { action: "quiet", calls: 3, model: "PRIVATE" }, "openclaw");
      assert.deepEqual(
        events.map((x) => [x.stage, x.logicalCalls, x.attempts, x.fallback]),
        [
          ["preload", 1, 1, false],
          ["hint", 3, 3, true],
          ["shortcut", 0, 0, false],
          ["native", 3, null, null],
        ],
      );
      assert(!JSON.stringify(events).includes(prompt));
      assert(!JSON.stringify(events).includes("PRIVATE"));
      assert.equal(env.model.seen.length, 4);
    },
  );
});

test("a failing consumer cannot stop delivery", async () => {
  await withGateway(
    {
      answer: { pick: "alpha-design" },
      preload: true,
      observe: () => {
        throw Error();
      },
    },
    async (env) => {
      assert.equal((await env.hint({ message: prompt })).why, "preload");
    },
  );
});

test("identical work can reuse a decision without a second provider request, even when its body is suppressed", async () => {
  const { readFile, writeFile } = await import("node:fs/promises");
  const events: DecisionInference[] = [];
  await withGateway({ answer: { pick: "alpha-design" }, preload: true, observe: (e) => events.push(e) }, async (env) => {
    const config = env.gatewayDir + "/preload.json";
    await writeFile(config, JSON.stringify({ ...JSON.parse(await readFile(config, "utf8")), reuse: true }));
    for (const session_id of ["a", "b", "b"]) await env.hint({ message: prompt, session_id, preload: "only" });
    assert.deepEqual(
      events.map((x) => [x.attempts, x.cached, x.suppressed]),
      [
        [1, false, false],
        [0, true, false],
        [0, true, true],
      ],
    );
    assert.equal(env.model.seen.length, 1);
    assert.equal((await env.activations(2)).length, 2);
  });
});

test("a caller's logical count stays distinct from attempts and partially observed usage", () => {
  const events: DecisionInference[] = [];
  const meter = measure((e) => events.push(e), "codex", 1, "hint")!;
  meter.count(true, true, 123, 0);
  meter.count(true, true, 22);
  meter.report("quiet", false, false, 1);
  assert.deepEqual(
    events.map((e) => [e.logicalCalls, e.attempts, e.inputTokens, e.outputTokens]),
    [[1, 2, 145, null]],
  );
});

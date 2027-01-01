import test from "node:test";
import assert from "node:assert/strict";
import plugin, { createHintAdmission } from "./index.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a small burst is immediate, sustained admissions are paced", async () => {
  let now = 0;
  const gate = createHintAdmission({ now: () => now, burst: 2, spacingMs: 10, windowMs: 100, limit: 10 });
  const signal = new AbortController().signal;
  (await gate.acquire("harness", signal))();
  (await gate.acquire("harness", signal))();
  let admitted = false;
  const waiting = gate.acquire("harness", signal).then((release) => { admitted = true; return release; });
  await tick();
  assert.equal(admitted, false);
  now = 10;
  const release = await waiting;
  assert.equal(admitted, true);
  release();
});

test("rolling limit remains authoritative for local admissions", async () => {
  let now = 0;
  const gate = createHintAdmission({ now: () => now, burst: 5, spacingMs: 1, windowMs: 100, limit: 2 });
  const signal = new AbortController().signal;
  const first = await gate.acquire("harness", signal);
  const second = await gate.acquire("harness", signal);
  let admitted = false;
  const waiting = gate.acquire("harness", signal).then((release) => { admitted = true; return release; });
  await tick();
  assert.equal(admitted, false);
  now = 101;
  first();
  await tick();
  const early = admitted;
  now = 202;
  second();
  (await waiting)();
  assert.equal(early, false, "reserve through completion even if the call crossed the window");
  assert.equal(admitted, true);
});

test("active limit queues fairly and cancellation releases the queue", async () => {
  const gate = createHintAdmission({ maxActive: 1, burst: 4, spacingMs: 1 });
  const signal = new AbortController().signal;
  const first = await gate.acquire("harness", signal);
  const cancelled = new AbortController();
  const failure = gate.acquire("harness", cancelled.signal);
  const next = gate.acquire("harness", signal);
  cancelled.abort(new Error("expired"));
  await assert.rejects(failure, /expired/);
  first();
  const release = await next;
  release();
  release();
});

test("queue and key bounds fail closed within the caller deadline", async () => {
  const gate = createHintAdmission({ maxActive: 1, maxQueued: 1, maxKeys: 1 });
  const signal = new AbortController().signal;
  const held = await gate.acquire("one", signal);
  const controller = new AbortController();
  const waiting = gate.acquire("one", controller.signal);
  await assert.rejects(gate.acquire("one", signal), /queue full/);
  await assert.rejects(gate.acquire("two", signal), /capacity reached/);
  controller.abort(new Error("deadline"));
  await assert.rejects(waiting, /deadline/);
  held();
});

test("the actual fallback hook uses admission and a neutral request avoids it", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "comb-admission-test-"));
  const token = path.join(dir, "token");
  const previousFetch = globalThis.fetch;
  const previous = { admission: process.env.COMB_HINT_ADMISSION, adapt: process.env.COMB_MODEL_ADAPT, profile: process.env.COMB_MODEL_PROFILE };
  try {
    await writeFile(token, "synthetic-token");
    process.env.COMB_HINT_ADMISSION = "1";
    process.env.COMB_MODEL_ADAPT = "1";
    process.env.COMB_MODEL_PROFILE = "gemma";
    const times = [];
    globalThis.fetch = async (_url, options) => {
      const call = JSON.parse(options.body);
      if (call.method === "theangryskills/hint") times.push(performance.now());
      return { status: 200, json: async () => ({ result: { status: "ok", action: "quiet" } }) };
    };
    let hook;
    plugin.register({ pluginConfig: { gatewayUrl: "http://localhost/mcp", tokenFile: token, hintSource: "gateway" }, registerTool() {}, on(name, fn) { if (name === "before_prompt_build") hook = fn; } });
    const ctx = (i) => ({ agentId: "main", sessionId: `session-${i}`, sessionKey: `key-${i}`, runId: `run-${i}` });
    const neutral = await hook({ prompt: "Count the letters of 'cloud'." }, ctx("neutral"));
    assert.match(neutral.prependContext, /locally computed literal result/);
    assert.equal(times.length, 0);
    await Promise.all(Array.from({ length: 6 }, (_, i) => hook({ prompt: `Handle the incident number ${i}.` }, ctx(i))));
    assert.equal(times.length, 6);
    assert.ok(times[5] - times[0] >= 900, `sixth request was not paced: ${times[5] - times[0]}ms`);
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries({ COMB_HINT_ADMISSION: previous.admission, COMB_MODEL_ADAPT: previous.adapt, COMB_MODEL_PROFILE: previous.profile })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test("the real inline preload path also uses the bounded queue", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "comb-preload-admission-"));
  const token = path.join(dir, "token");
  const previousFetch = globalThis.fetch;
  const previous = process.env.COMB_HINT_ADMISSION;
  try {
    await writeFile(token, "synthetic-token");
    process.env.COMB_HINT_ADMISSION = "1";
    const calls = [];
    globalThis.fetch = async (_url, options) => {
      const call = JSON.parse(options.body);
      if (call.method === "theangryskills/hint") calls.push({ at: performance.now(), preload: call.params.preload });
      return { status: 200, json: async () => ({ result: { status: "ok", action: "quiet", why: "no_fit" } }) };
    };
    let hook;
    plugin.register({ pluginConfig: { gatewayUrl: "http://localhost/mcp", tokenFile: token, hintSource: "gateway", preload: true, inlinePreload: true }, registerTool() {}, on(name, fn) { if (name === "before_prompt_build") hook = fn; } });
    await Promise.all(Array.from({ length: 6 }, (_, i) => hook({ prompt: `Investigate synthetic incident ${i}.` }, { agentId: "main", sessionId: `inline-${i}`, sessionKey: `inline-key-${i}`, runId: `inline-run-${i}` })));
    assert.deepEqual(calls.map((call) => call.preload), Array(6).fill("only"));
    assert.ok(calls[5].at - calls[0].at >= 900, `sixth preload was not paced: ${calls[5].at - calls[0].at}ms`);
  } finally {
    globalThis.fetch = previousFetch;
    if (previous === undefined) delete process.env.COMB_HINT_ADMISSION; else process.env.COMB_HINT_ADMISSION = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

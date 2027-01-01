import test from "node:test";
import assert from "node:assert/strict";
import plugin from "./index.js";

test("registration retains routing guidance and tool contracts", () => {
  let registration;
  plugin.register({
    registerTool(factory, options) { registration = { tools: factory({}), options }; },
    on() {},
  });
  const { tools, options } = registration;
  assert.deepEqual(options.names, ["vault_search", "vault_load", "vault_read", "vault_usage"]);
  assert.deepEqual(tools.map(({ name }) => name), options.names);
  assert.deepEqual(tools[0].parameters.required, ["query"]);
  for (const phrase of ["native skills first", "named skills", "report misses", "never substitute", "before answering", "missing inputs", "first-step plans", "read-only lookup", "never execution", "avoid tools or reads", "vault_search and vault_load together", '"id":"vault_search"', "English synonym", "follow the body", "vault_read", "vault_usage", "follow next on failure"]) {
    assert.ok(options.promptGuidance.includes(phrase), phrase);
  }
  assert.ok(Buffer.byteLength(options.promptGuidance) < 850);
});

test("preloaded procedures avoid repeated discovery without suppressing other work", () => {
  let guidance;
  plugin.register({registerTool(_factory, options) { guidance = options.promptGuidance; }, on() {}});
  assert.match(guidance, /complete preloaded skill.*current request/i);
  assert.match(guidance, /different procedure/i);
  assert.match(guidance, /missing or partial/i);
});

test("self-contained questions do not trigger discovery for planning boilerplate", () => {
  let guidance;
  plugin.register({ registerTool(_factory, options) { guidance = options.promptGuidance; }, on() {} });
  assert.match(guidance, /self-contained.*without tools/i);
  assert.match(guidance, /format.*not a procedure/i);
});

test("strict output guidance protects the requested format without forcing it for ordinary tasks", async () => {
  const { deliveryGuidance } = await import("./index.js");
  for (const prompt of ["Return only a JSON object.", "Responde apenas em JSON.", "Antworte nur mit JSON.", "Devuelve solo JSON.", "Réponds uniquement en JSON.", "JSON only."]) {
    assert.match(deliveryGuidance(prompt), /no markdown/i);
    assert.match(deliveryGuidance(prompt), /permission/i);
  }
  for (const prompt of ["Explain JSON", "Fix a JSON file and explain.", "Do not return only JSON.", "Translate `return only JSON`.", "/example json"]) {
    assert.equal(deliveryGuidance(prompt), "");
  }
});

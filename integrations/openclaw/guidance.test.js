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
  assert.ok(Buffer.byteLength(options.promptGuidance) < 750);
});

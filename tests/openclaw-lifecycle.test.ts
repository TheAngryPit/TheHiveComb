import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

type Context = { agentId: string; sessionId: string; delegateId?: string; delegate_id?: string };
type Tool = { name: string; execute: (id: string, params: { name: string }) => Promise<unknown> };
type ToolFactory = (ctx: Context) => Tool[];
type Hook = (event: Record<string, unknown>, ctx: Context) => unknown;
type Request = {
  method: string;
  id: number;
  params: { _meta: { context_id: string; delegate_id?: string }; seen?: { loaded: string[] } };
};

test("rotation invalidates the replaced session even when its key is unavailable", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "comb-lifecycle-"));
  const token = path.join(dir, "token");
  await writeFile(token, "synthetic");
  const calls: string[] = [];
  const hooks: Record<string, Hook> = {};
  let factory: ToolFactory = () => [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const request: Request = JSON.parse(String(init?.body));
    if (request.method === "tools/call") calls.push(request.params._meta.context_id);
    return Response.json({
      jsonrpc: "2.0",
      id: request.id,
      result: { structuredContent: { status: "ok", name: "synthetic", body: "procedure" } },
    });
  };
  try {
    const api = {
      pluginConfig: { gatewayUrl: "http://127.0.0.1/mcp", tokenFile: token },
      config: {},
      runtime: {},
      logger: { warn() {}, info() {} },
      registerTool(f: ToolFactory) {
        factory = f;
      },
      on(n: string, f: Hook) {
        hooks[n] = f;
      },
    };
    const plugin = (await import(pathToFileURL(path.resolve("integrations/openclaw/index.js")).href)).default;
    plugin.register(api);
    const tool = factory({ agentId: "agent", sessionId: "old-session" }).find((x) => x.name === "vault_load");
    await tool!.execute("one", { name: "synthetic" });
    await hooks.after_compaction!({ previousSessionId: "old-session" }, { agentId: "agent", sessionId: "new-session" });
    await tool!.execute("two", { name: "synthetic" });
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0], calls[1]);
  } finally {
    globalThis.fetch = original;
    await rm(dir, { recursive: true, force: true });
  }
});

test("a pending load cannot mark the new context as loaded after compaction", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "comb-lifecycle-"));
  const token = path.join(dir, "token");
  await writeFile(token, "synthetic");
  const hooks: Record<string, Hook> = {};
  let factory: ToolFactory = () => [];
  let start!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let seen: { loaded: string[] } | undefined;
  const original = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const request: Request = JSON.parse(String(init?.body));
    if (request.method === "tools/call") {
      start();
      await pending;
      return Response.json({
        jsonrpc: "2.0",
        id: request.id,
        result: { structuredContent: { status: "ok", name: "synthetic", body: "procedure" } },
      });
    }
    if (request.method === "theangryskills/hint") seen = request.params.seen;
    return Response.json({ jsonrpc: "2.0", id: request.id, result: { status: "ok", action: "quiet" } });
  };
  try {
    const ctx = { agentId: "agent", sessionId: "race-session" };
    const api = {
      pluginConfig: { gatewayUrl: "http://127.0.0.1/mcp", tokenFile: token, hintSource: "gateway" },
      config: {},
      runtime: {},
      logger: { warn() {}, info() {} },
      registerTool(f: ToolFactory) {
        factory = f;
      },
      on(n: string, f: Hook) {
        hooks[n] = f;
      },
    };
    const plugin = (await import(pathToFileURL(path.resolve("integrations/openclaw/index.js")).href)).default;
    plugin.register(api);
    const tool = factory(ctx).find((x) => x.name === "vault_load");
    const load = tool!.execute("one", { name: "synthetic" });
    await started;
    await hooks.after_compaction!({}, ctx);
    finish();
    await assert.rejects(load, /context or permissions changed/i);
    await hooks.before_prompt_build!({ currentUserMessage: "Please do this work" }, ctx);
    assert.deepEqual(seen?.loaded, []);
  } finally {
    globalThis.fetch = original;
    await rm(dir, { recursive: true, force: true });
  }
});

for (const mode of ["shortcut", "shortcut_compact", "vault_load", "vault_read"]) {
  test(`${mode} rejects a read after permissions change`, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "comb-view-"));
    const token = path.join(dir, "token");
    await writeFile(token, "synthetic");
    const hooks: Record<string, Hook> = {};
    let factory: ToolFactory = () => [];
    let start!: () => void;
    let finish!: () => void;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const original = globalThis.fetch;
    globalThis.fetch = async (_input, init) => {
      const request: Request = JSON.parse(String(init?.body));
      start();
      await pending;
      return Response.json({
        jsonrpc: "2.0",
        id: request.id,
        result: { structuredContent: { status: "ok", name: "synthetic", body: "secret procedure" } },
      });
    };
    try {
      const ctx = { agentId: "agent", sessionId: `view-${mode}` };
      const entries: Record<string, { enabled: boolean }> = {};
      const api = {
        pluginConfig: { gatewayUrl: "http://127.0.0.1/mcp", tokenFile: token },
        config: { skills: { entries } },
        runtime: {},
        logger: { warn() {}, info() {} },
        registerTool(f: ToolFactory) {
          factory = f;
        },
        on(n: string, f: Hook) {
          hooks[n] = f;
        },
      };
      const plugin = (await import(pathToFileURL(path.resolve("integrations/openclaw/index.js")).href)).default;
      plugin.register(api);
      const result = mode.startsWith("shortcut")
        ? Promise.resolve(hooks.before_prompt_build!({ currentUserMessage: "/synthetic" }, ctx))
        : factory(ctx)
            .find((x) => x.name === mode)!
            .execute("one", { name: "synthetic" });
      await started;
      if (mode === "shortcut_compact") await hooks.after_compaction!({}, ctx);
      else api.config.skills.entries.synthetic = { enabled: false };
      finish();
      if (mode.startsWith("shortcut")) assert.equal(await result, undefined);
      else await assert.rejects(result, /context or permissions changed/i);
    } finally {
      globalThis.fetch = original;
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("short preloads keep procedure and tell the agent how to obtain companion handles", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "comb-resources-"));
  const token = path.join(dir, "token");
  await writeFile(token, "synthetic");
  const hooks: Record<string, Hook> = {};
  const original = globalThis.fetch;
  const handle = "v:0123456789abcdef01234567";
  const ctx = { agentId: "agent", sessionId: "resources-session" };
  let rotate = false;
  globalThis.fetch = async (_input, init) => {
    const request: Request = JSON.parse(String(init?.body));
    if (rotate && request.method === "theangryskills/hint") await hooks.after_compaction!({}, ctx);
    const result =
      request.method === "theangryskills/library"
        ? { status: "ok", skills: [{ name: "synthetic", description: "A helpful procedure" }], openclaw_selection_only: true }
        : request.method === "theangryskills/hint"
          ? {
              status: "ok",
              action: "hint",
              why: rotate ? "preload_reference" : "preload",
              selection_only: true,
              preserve_steps: true,
              skill: "synthetic",
              handle,
            }
          : { structuredContent: { status: "ok", name: "synthetic", handle, body: "procedure", resources_total: 1, resources: [] } };
    return Response.json({ jsonrpc: "2.0", id: request.id, result });
  };
  try {
    const api = {
      pluginConfig: { gatewayUrl: "http://127.0.0.1/mcp", tokenFile: token, preload: true, hintSource: "gateway" },
      config: {},
      runtime: {},
      logger: { warn() {}, info() {} },
      registerTool() {},
      on(n: string, f: Hook) {
        hooks[n] = f;
      },
    };
    const plugin = (await import(pathToFileURL(path.resolve("integrations/openclaw/index.js")).href)).default;
    plugin.register(api);
    const result = await hooks.before_prompt_build!(
      { currentUserMessage: "Please do a task" },
      { agentId: "agent", sessionId: "resources-session" },
    );
    assert.deepEqual(typeof result, "object");
    assert.match(JSON.stringify(result), /procedure/);
    assert.match(JSON.stringify(result), /who acts/);
    assert.match(JSON.stringify(result), /companion file handles call vault_load/);
    assert.match(JSON.stringify(result), /v:0123456789abcdef01234567/);
    assert.doesNotMatch(JSON.stringify(result), /no search or load needed/i);
    rotate = true;
    assert.equal(await hooks.before_prompt_build!({ currentUserMessage: "Please load a long procedure" }, ctx), undefined);
  } finally {
    globalThis.fetch = original;
    await rm(dir, { recursive: true, force: true });
  }
});

test("explicit delegates keep separate session contexts", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "comb-delegates-"));
  const token = path.join(dir, "token");
  await writeFile(token, "synthetic");
  let factory: ToolFactory = () => [];
  const calls: Array<{ context_id: string; delegate_id?: string }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const request: Request = JSON.parse(String(init?.body));
    if (request.method === "tools/call") calls.push(request.params._meta);
    return Response.json({
      jsonrpc: "2.0",
      id: request.id,
      result: { structuredContent: { status: "ok", name: "synthetic", body: "procedure" } },
    });
  };
  try {
    const api = {
      pluginConfig: { gatewayUrl: "http://127.0.0.1/mcp", tokenFile: token },
      config: {},
      runtime: {},
      logger: { warn() {}, info() {} },
      registerTool(f: ToolFactory) {
        factory = f;
      },
      on() {},
    };
    const plugin = (await import(pathToFileURL(path.resolve("integrations/openclaw/index.js")).href)).default;
    plugin.register(api);
    for (const ctx of [
      { agentId: "agent", sessionId: "shared", delegateId: "one" },
      { agentId: "agent", sessionId: "shared", delegate_id: "two" },
      { agentId: "agent", sessionId: "shared" },
    ]) {
      await factory(ctx)
        .find((x) => x.name === "vault_load")!
        .execute("call", { name: "synthetic" });
    }
    assert.notEqual(calls[0]!.context_id, calls[1]!.context_id);
    assert.notEqual(calls[1]!.context_id, calls[2]!.context_id);
    assert.deepEqual(
      calls.map((x) => x.delegate_id),
      ["one", "two", undefined],
    );
  } finally {
    globalThis.fetch = original;
    await rm(dir, { recursive: true, force: true });
  }
});

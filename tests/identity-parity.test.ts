import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexPromptHook } from "../src/gateway/router-skill.js";

test("Rust and JavaScript hooks scope a context generation equally", async () => {
  const dir = await mkdtemp(join(tmpdir(), "comb-scope-"));
  const token = join(dir, "token");
  const script = join(dir, "hook.mjs");
  const binary =
    process.env.COMB_TEST_RUST_HOOK ?? join(process.cwd(), "dist", "src", "native", `comb-hook-${process.platform}-${process.arch}`);
  const requests: Record<string, unknown>[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (b) => chunks.push(b));
    req.on("end", () => {
      requests.push(JSON.parse(Buffer.concat(chunks).toString()).params);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { status: "ok", action: "hint", text: "ok" } }));
    });
  });
  try {
    await writeFile(token, "a".repeat(64), { mode: 0o600 });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const port = addr.port;
    await writeFile(
      script,
      codexPromptHook("comb", { url: `http://127.0.0.1:${port}/mcp`, tokenFile: token, nodePath: process.execPath }, script).script,
    );
    async function run(rust: boolean, input: object) {
      const before = requests.length;
      const child = spawn(
        rust ? binary! : process.execPath,
        rust ? [String(port), token, "fallback", "/usr/bin/false", script] : [script],
      );
      child.stdin.end(JSON.stringify({ prompt: "hello", ...input }));
      const code = await new Promise<number | null>((resolve) => child.on("exit", resolve));
      assert.equal(code, 0);
      assert.equal(requests.length, before + 1);
      return requests.at(-1)!;
    }
    const inputs = [
      { session_id: "s", agent_id: "a", delegate_id: "d", context_id: "c" },
      { session_id: "s", agent_id: "a", delegate_id: "d", context_id: "c", context_epoch: 0 },
      { session_id: "s", agent_id: "a", delegate_id: "d", context_id: "c", context_epoch: 1 },
      { session_id: "s", context_epoch: 0 },
      { session_id: "s", agent_id: "a", context_epoch: -1 },
      { session_id: "s", context_epoch: null },
    ];
    const pairs = [];
    for (const input of inputs) {
      const js = await run(false, input);
      const rust = await run(true, input);
      assert.deepEqual(rust, js);
      pairs.push(js);
    }
    assert.notEqual(pairs[1]!.context_id, pairs[2]!.context_id);
    assert.ok(pairs[3]!.context_id);
    assert.equal(pairs[4]!.session_id, undefined);
    assert.equal(pairs[5]!.session_id, undefined);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

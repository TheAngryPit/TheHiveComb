import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { compileMap } from "./hint.js";
import plugin from "./index.js";

const groups = [["cold storage", "stockage froid"], ["delivery", "livraison"]];

test("expansion is bounded, phrase aware, and leaves shortcuts and long queries intact", () => {
  const map = compileMap(groups);
  assert.equal(map.expand("stockage froid livraison"), "stockage froid livraison cold storage delivery");
  assert.equal(map.expand("stockage froide"), "stockage froide");
  assert.equal(map.expand("/stockage froid"), "/stockage froid");
  assert.equal(map.expand("livraison"), "livraison");
  const long = `stockage froid ${"x".repeat(240)}`;
  assert.equal(map.expand(long), long);
  assert.throws(() => compileMap([["", "x"]]));
});

test("ranking favors coverage, retains ties and exact names, and preserves candidate objects", () => {
  const map = compileMap(groups);
  const candidates = [
    { name: "other", description: "delivery" },
    { name: "cold-storage", description: "delivery", handle: "v:abc" },
    { name: "same", description: "delivery" },
    { name: "stockage froid livraison", description: "" },
  ];
  const ranked = map.rank("stockage froid livraison", candidates);
  assert.deepEqual(ranked, [candidates[3], candidates[1], candidates[0], candidates[2]]);
  assert.equal(ranked[1], candidates[1]);
  assert.equal(ranked[1].handle, "v:abc");
  assert.deepEqual(map.rank("unrelated", candidates), candidates);
});

test("plugin opts in only with a valid map and keeps one request and incomplete order", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "comb-adaptive-"));
  const oldFetch = globalThis.fetch;
  const oldFlag = process.env.THEHIVECOMB_ADAPTIVE_SEARCH;
  const oldMap = process.env.THEHIVECOMB_SEARCH_MAP;
  try {
    const token = path.join(dir, "token"), map = path.join(dir, "map.json");
    await writeFile(token, "test-token");
    await writeFile(map, JSON.stringify(groups));
    let tool, requests = [], incomplete = false;
    plugin.register({ pluginConfig: { gatewayUrl: "http://localhost/mcp", tokenFile: token }, registerTool(factory) { tool = factory({}).find((item) => item.name === "vault_search"); }, on() {} });
    globalThis.fetch = async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return { status: 200, json: async () => ({ result: { structuredContent: { status: "ok", candidates: [{ name: "other", description: "delivery", handle: "v:1" }, { name: "cold-storage", description: "delivery", handle: "v:2" }], total_skills: 2, ...(incomplete ? { scan_complete: false } : {}) } } }) };
    };
    process.env.THEHIVECOMB_SEARCH_MAP = map;
    delete process.env.THEHIVECOMB_ADAPTIVE_SEARCH;
    let result = await tool.execute("id", { query: "stockage froid livraison" });
    assert.equal(requests[0].params.arguments.query, "stockage froid livraison");
    assert.equal(result.details.candidates[0].handle, "v:1");
    process.env.THEHIVECOMB_ADAPTIVE_SEARCH = "1";
    result = await tool.execute("id", { query: "stockage froid livraison" });
    assert.equal(requests[1].params.arguments.query, "stockage froid livraison cold storage delivery");
    assert.equal(result.details.candidates[0].handle, "v:2");
    incomplete = true;
    result = await tool.execute("id", { query: "stockage froid livraison" });
    assert.equal(result.details.candidates[0].handle, "v:1");
    await writeFile(map, "invalid");
    await tool.execute("id", { query: "stockage froid livraison" });
    assert.equal(requests[3].params.arguments.query, "stockage froid livraison");
    assert.equal(requests.length, 4);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldFlag === undefined) delete process.env.THEHIVECOMB_ADAPTIVE_SEARCH; else process.env.THEHIVECOMB_ADAPTIVE_SEARCH = oldFlag;
    if (oldMap === undefined) delete process.env.THEHIVECOMB_SEARCH_MAP; else process.env.THEHIVECOMB_SEARCH_MAP = oldMap;
    await rm(dir, { recursive: true, force: true });
  }
});

test("opt-in query formation preserves named-skill guidance", () => {
  const env = process.env;
  const flag = env.THEHIVECOMB_ADAPTIVE_SEARCH, file = env.THEHIVECOMB_SEARCH_MAP;
  try {
    env.THEHIVECOMB_ADAPTIVE_SEARCH = "1";
    env.THEHIVECOMB_SEARCH_MAP = path.resolve("terms.json");
    plugin.register({ registerTool(factory) {
      const description = factory({}).find(t => t.name === "vault_search").description;
      assert.match(description, /decisive condition/);
      assert.match(description, /retry once/);
      assert.match(description, /Never substitute/);
    }, on() {} });
  } finally {
    if (flag === undefined) delete env.THEHIVECOMB_ADAPTIVE_SEARCH; else env.THEHIVECOMB_ADAPTIVE_SEARCH = flag;
    if (file === undefined) delete env.THEHIVECOMB_SEARCH_MAP; else env.THEHIVECOMB_SEARCH_MAP = file;
  }
});

test("bounded check: reranking is a stable permutation of visible handles", () => {
  const map = compileMap(groups);
  const rows = Array.from({ length: 6 }, (_, i) => ({
    name: "entry-" + i, handle: "v:" + i,
    description: ["delivery", "cold storage", "delivery cold storage"][i % 3]
  }));
  for (let mask = 0; mask < 64; mask++) {
    const visible = rows.filter((_, i) => mask & (1 << i));
    for (const query of ["livraison", "stockage froid", "stockage froid livraison", "unknown"]) {
      const ranked = map.rank(query, visible);
      assert.equal(ranked.length, visible.length);
      assert.deepEqual(new Set(ranked), new Set(visible));
      assert.deepEqual(map.rank(query, ranked), ranked);
      for (const row of visible) {
        assert.deepEqual(ranked.filter(r => r.description === row.description),
          visible.filter(r => r.description === row.description));
      }
    }
  }
});

test("preload synonyms stay local to the task and never include the response schema", () => {
  const map = compileMap([...groups, ["handoff", "passagem"], ["internal", "interno"]]);
  assert.equal(map.discoveryTerms("Livraison en stockage froid.\n\nFor the internal handoff return only JSON."), "cold storage delivery");
  assert.equal(map.discoveryTerms("Livraison en stockage froid.\n\nPassagem."), "cold storage delivery handoff");
  assert.equal(map.discoveryTerms("/stockage livraison"), "");
  assert.equal(map.discoveryTerms("Everything is fine."), "");
  assert.equal(map.discoveryTerms("cold storage delivery"), "");
});

test("a format request followed by evidence must keep the evidence", () => {
  const map = compileMap(groups);
  assert.equal(map.discoveryTerms("Help.\n\nReturn only JSON. La livraison concerne le stockage froid."), "cold storage delivery");
  assert.equal(map.discoveryTerms("Help.\n\nReturn only JSON if livraison is late."), "delivery");
});

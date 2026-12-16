import fs from "node:fs";
import path from "node:path";
import { cli, fixtureSkills, http, recorder, rpc, rpcBody, sleep, tool, treeDigest } from "../lib/core.mjs";

const total = Object.keys(fixtureSkills).length;

export default async function run(state) {
  const rec = recorder(state, "gateway-vault-mcp");
  const before = treeDigest(state.vault);
  await rec.step("auth-denied", "HTTP POST /mcp", async () => {
    const none = await http(state, rpcBody("initialize"), { token: "" });
    const bad = await http(state, rpcBody("initialize"), { token: "0".repeat(64) });
    return {
      input: "no token, then a well-formed unknown token",
      output: { none: [none.status, none.json], bad: [bad.status, bad.json] },
      checks: [["no token is 401 token_required", none.status === 401 && none.json?.reason === "token_required"], ["unknown token is 401", bad.status === 401]],
    };
  });
  await rec.step("transport-guards", "HTTP requests the gateway must refuse", async () => {
    const get = await http(state, "", { method: "GET" });
    const elsewhere = await http(state, rpcBody("initialize"), { pathname: "/elsewhere" });
    const origin = await http(state, rpcBody("initialize"), { headers: { Origin: "https://evil.example" } });
    const batch = await http(state, [rpcBody("initialize")]);
    const notJson = await http(state, "x", { headers: { "Content-Type": "text/plain" } });
    const broken = await http(state, "{not json");
    return {
      input: "GET /mcp, POST /elsewhere, a web Origin, a JSON-RPC batch, text/plain, a broken body (each with a valid token)",
      output: { get: [get.status, get.json], elsewhere: [elsewhere.status, elsewhere.json], origin: [origin.status, origin.json], batch: [batch.status, batch.json], notJson: [notJson.status, notJson.json], broken: [broken.status, broken.json] },
      checks: [
        ["GET is 405 method_not_allowed", get.status === 405 && get.json?.reason === "method_not_allowed"],
        ["another path is 404 not_found", elsewhere.status === 404 && elsewhere.json?.reason === "not_found"],
        ["a web Origin is 403 transport_denied", origin.status === 403 && origin.json?.reason === "transport_denied"],
        ["a batch is 400 batch_unsupported", batch.status === 400 && batch.json?.reason === "batch_unsupported"],
        ["text/plain is 415 json_required", notJson.status === 415 && notJson.json?.reason === "json_required"],
        ["a broken body is 400 invalid_request", broken.status === 400 && broken.json?.reason === "invalid_request"],
      ],
    };
  });
  await rec.step("initialize", "MCP initialize", async () => {
    const r = await rpc(state, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "verify-thehivecomb", version: "0" } });
    const text = r.result?.instructions ?? "";
    return {
      input: "initialize 2025-06-18",
      output: r,
      checks: [
        ["server is theangry-skills-gateway", r.result?.serverInfo?.name === "theangry-skills-gateway"],
        ["echoes the supported protocol version", r.result?.protocolVersion === "2025-06-18"],
        ["says owner vault, read-only, with the fixture count", /Owner vault: read-only/.test(text) && text.includes(`Vault: ${total} skills`)],
        ["says the vault is ungoverned and uncertified", /Ungoverned and uncertified/.test(text)],
      ],
    };
  });
  await rec.step("tools-list", "MCP tools/list", async () => {
    const r = await rpc(state, "tools/list", {});
    const names = (r.result?.tools ?? []).map((row) => row.name);
    return {
      input: "tools/list",
      output: names,
      checks: [
        ["offers exactly search, describe, load, read_resource, catalog, in that order", names.join(",") === "search,describe,load,read_resource,catalog"],
        ["every tool is read-only", (r.result?.tools ?? []).every((row) => row.annotations?.readOnlyHint === true)],
      ],
    };
  });
  await rec.step("catalog", "MCP tool catalog", async () => {
    const r = await tool(state, "catalog", {});
    const sum = (r.result?.categories ?? []).reduce((count, row) => count + row.count, 0);
    return {
      input: "catalog {}",
      output: r,
      checks: [["ok and counts the fixture skills", r.result?.status === "ok" && r.result?.total_skills === total], ["category counts add up to the total", sum === r.result?.total_skills]],
    };
  });
  let handle = null;
  await rec.step("search-hit", "MCP tool search", async () => {
    const r = await tool(state, "search", { query: "landing page typography" });
    handle = r.result?.candidates?.[0]?.handle ?? null;
    return {
      input: 'search {"query":"landing page typography"}',
      output: r,
      checks: [
        ["top candidate is verify-landing-typography", r.result?.candidates?.[0]?.name === "verify-landing-typography"],
        ["it carries a v: handle", /^v:[0-9a-f]{24}$/.test(handle ?? "")],
        ["the answer reports the whole vault in scope", r.result?.scope === "all"],
      ],
    };
  });
  await rec.step("search-miss", "MCP tool search", async () => {
    const r = await tool(state, "search", { query: "zzqxv unmatched quokka" });
    return {
      input: 'search {"query":"zzqxv unmatched quokka"}',
      output: r,
      checks: [["ok with no candidates (a miss is not an error)", r.result?.status === "ok" && r.result?.candidates?.length === 0]],
    };
  });
  await rec.step("describe", "MCP tool describe", async () => {
    const r = await tool(state, "describe", { handle });
    return {
      input: "describe {handle}",
      output: r,
      checks: [["ok", r.result?.status === "ok"], ["names the skill and lists its file refs/guide.md", r.result?.candidate?.name === "verify-landing-typography" && r.result?.candidate?.resources?.[0]?.path === "refs/guide.md"]],
    };
  });
  let resource = null;
  let loaded = null;
  await rec.step("load", "MCP tool load", async () => {
    const r = await tool(state, "load", { handle });
    loaded = r.result;
    resource = r.result?.resources?.[0]?.handle ?? null;
    return {
      input: "load {handle}",
      output: r,
      checks: [
        ["body is the fixture's SKILL.md (canary)", (r.result?.body ?? "").includes("CANARY-BODY-landing-7f3a")],
        ["lists refs/guide.md with an r: handle", r.result?.resources?.[0]?.path === "refs/guide.md" && /^r:[0-9a-f]{24}$/.test(resource ?? "")],
        ["names a 32-hex revision and counts one resource", /^[0-9a-f]{32}$/.test(r.result?.revision ?? "") && r.result?.resources_total === 1],
        ["says it is neither governed nor certified", r.result?.governed === false && r.result?.certified === false],
      ],
    };
  });
  await rec.step("load-by-name", "MCP tool load", async () => {
    const r = await tool(state, "load", { name: "Verify-Landing-Typography" });
    return {
      input: 'load {"name":"Verify-Landing-Typography"}',
      output: r,
      checks: [["a name in other case resolves to the same handle", r.result?.handle === loaded?.handle], ["and returns the same body", r.result?.body === loaded?.body]],
    };
  });
  for (const [label, prefix] of [["dollar", "$"], ["slash", "/"]]) {
    await rec.step("shortcut-" + label, "MCP tool load", async () => {
      const name = prefix + "verify-landing-typography";
      const exact = await tool(state, "load", { name });
      const missing = await tool(state, "load", { name: name + "-missing" });
      return {
        input: [name, name + "-missing"],
        output: { exact, missing },
        checks: [
          ["same body and handle", Boolean(loaded?.body) && exact.result?.body === loaded.body && exact.result?.handle === loaded.handle],
          ["no substitution for a miss", missing.result?.status === "not_found" && !missing.result.body && !missing.result.closest],
        ],
      };
    });
  }
  await rec.step("read-resource", "MCP tool read_resource", async () => {
    const r = await tool(state, "read_resource", { handle: resource });
    return { input: "read_resource {handle}", output: r, checks: [["returns the file's canary text", JSON.stringify(r.result).includes("CANARY-GUIDE-TEXT-7f3a")]] };
  });
  await rec.step("load-not-found", "MCP tool load", async () => {
    const r = await tool(state, "load", { name: "no-such-skill-xyz" });
    return {
      input: 'load {"name":"no-such-skill-xyz"}',
      output: r,
      checks: [["not_found and flagged as an error", r.result?.status === "not_found" && r.isError === true], ["says what call would work (next)", Boolean(r.result?.next)]],
    };
  });
  await rec.step("errors-name-the-next-call", "MCP tools search and load", async () => {
    const empty = await tool(state, "search", { query: "" });
    const near = await tool(state, "load", { name: "verify-landing-typograph" });
    const wrong = await tool(state, "load", { handle: `v:${"1".repeat(24)}` });
    return {
      input: "search {query:''}, load a near-miss name, load an unknown handle",
      output: { empty, near, wrong },
      checks: [
        ["an empty query is invalid_request / query_required with a next", empty.result?.status === "invalid_request" && empty.result?.reason === "query_required" && typeof empty.result?.next === "string"],
        ["a near-miss name is unknown_name and names the closest skill", near.result?.reason === "unknown_name" && JSON.stringify(near.result?.closest ?? []).includes("verify-landing-typography")],
        ["an unknown handle is unknown_handle with a next", wrong.result?.reason === "unknown_handle" && typeof wrong.result?.next === "string"],
      ],
    };
  });
  await rec.step("usage-second-view", "CLI v2 gateway usage --action summary", async () => {
    let r;
    for (let i = 0; i < 20; i += 1) {
      r = cli(state, ["usage", "--gateway-dir", state.gateway_dir, "--action", "summary"]);
      if ((r.json?.rows ?? []).some((row) => row.folder === "verify-landing-typography")) break;
      await sleep(250);
    }
    const row = (r.json?.rows ?? []).find((item) => item.folder === "verify-landing-typography");
    return { input: r.command, output: r, checks: [["the gateway recorded the load, the describe and the read", row?.loads >= 1 && row?.describes >= 1 && row?.reads >= 1]] };
  });
  await rec.step("vault-unchanged", "filesystem", async () => {
    const after = treeDigest(state.vault);
    return { input: "digest of the fixture vault before and after", output: { before, after }, checks: [["the vault is byte-identical (read-only holds)", before === after]] };
  });
  await rec.step("stale-handle", "MCP tool load after the operator edits a skill", async () => {
    const skillFile = path.join(state.vault, "verify-sql-review", "SKILL.md");
    const original = fs.readFileSync(skillFile);
    const found = await tool(state, "search", { query: "sql migrations locking rollback" });
    const oldHandle = found.result?.candidates?.[0]?.handle;
    let stale = null;
    let fresh = null;
    try {
      fs.writeFileSync(skillFile, original.toString().replace("CANARY-BODY-sql-0be8", "CANARY-BODY-sql-EDITED"));
      await sleep(1200);
      stale = await tool(state, "load", { handle: oldHandle });
      fresh = await tool(state, "load", { handle: stale.result?.current_handle });
    } finally {
      fs.writeFileSync(skillFile, original);
      await sleep(1200);
    }
    const restored = await tool(state, "load", { name: "verify-sql-review" });
    return {
      input: "edit verify-sql-review, load the pre-edit handle, load current_handle, restore the file",
      output: { stale, fresh, restored, digest_restored: treeDigest(state.vault) === before },
      checks: [
        ["the old handle answers stale_handle with a current_handle", stale?.result?.reason === "stale_handle" && Boolean(stale?.result?.current_handle)],
        ["current_handle loads the edited body", (fresh?.result?.body ?? "").includes("CANARY-BODY-sql-EDITED")],
        ["restoring the file restores the body and the vault digest", (restored.result?.body ?? "").includes("CANARY-BODY-sql-0be8") && treeDigest(state.vault) === before],
      ],
    };
  });
  return rec.finish();
}

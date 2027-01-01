import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { hostHome } from "../home.js";
import { scanRegistry } from "../gateway/registry.js";
import { UsageStore } from "../gateway/usage.js";
import { guideShare, shareSnapshot } from "./onboard-share.js";
import { display } from "./onboard.js";

async function evidence(file: string) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 4_000_000) throw new Error("Invalid catalog file.");
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== stat.size) throw new Error("Catalog changed during read.");
    return buffer.toString("utf8", 0, bytesRead);
  } finally { await handle.close(); }
}

function flags(args: string[], allowed: string[]) {
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    const value = key === "--json" ? "yes" : args[++i];
    if (!allowed.includes(key) || values.has(key) || !value?.trim() || value.startsWith("--")) {
      throw new Error("Invalid options. See thehivecomb onboard --help.");
    }
    values.set(key, value);
  }
  return values;
}

async function native(args: string[]) {
  const host = args[0];
  const direct = host === "openclaw" || host === "codex";
  if (!direct && !["pi", "pi-roam", "hermes", "claude"].includes(host)) throw new Error("Unknown harness.");
  const allowed = host === "openclaw" ? ["--agent", "--bin"] : host === "codex" ? ["--project", "--bin"] : ["--evidence"];
  const opts = flags(args.slice(1), [...allowed, "--json"]);
  const bin = opts.get("--bin");
  const file = opts.get("--evidence");
  if (host === "openclaw" && !opts.has("--agent")) throw new Error("Specify an OpenClaw --agent ID.");
  const result = host === "openclaw"
    ? await (await import("./onboard-openclaw.js")).openclawCatalog(opts.get("--agent")!, bin)
    : host === "codex"
    ? await (await import("./onboard-codex.js")).codexCatalog(opts.get("--project") ?? process.cwd(), bin)
    : await (await import("./onboard-hosts.js")).hostCatalog(host, file ? await evidence(file) : undefined);
  const source = direct ? "native" : "export";
  if (opts.has("--json")) console.log(JSON.stringify({ host, source, ...result, loadVerified: false }));
  else {
    console.log(`${display(result.agent)} · ${source} · ${result.skills.length} entries. No load or execution verified.`);
    for (const row of result.skills) console.log(`${row.status}  ${display(row.name)}`);
  }
}

async function access(args: string[], sharing: boolean) {
  const opts = flags(args, ["--gateway-dir", "--harness-id", ...(sharing ? [] : ["--json", "--history-agent"])]);
  const dir = path.resolve(opts.get("--gateway-dir") ?? path.join(hostHome(), ".theangryskills", "gateway"));
  const id = opts.get("--harness-id");
  const agent = opts.get("--history-agent");
  if (agent && (!id || !/^[A-Za-z0-9._-]{1,64}$/.test(agent))) throw new Error("Provide a registration and a valid agent for history.");
  if (!id) {
    const rows = await scanRegistry(dir);
    if (rows.includes(null)) throw new Error("Incomplete registration list. Check the gateway directory.");
    const registrations = rows.flatMap(row => row ? [{ host: row.host, id: row.id }] : []);
    if (opts.has("--json")) console.log(JSON.stringify({ registrations }));
    else {
      console.log("Choose a registration with --harness-id. Each registration may cover several sessions.");
      for (const row of registrations) console.log(display(row.id));
      if (!registrations.length) console.log("No registrations here. Check --gateway-dir or enroll a trusted vault first.");
    }
    return;
  }
  if (sharing) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("Sharing requires an interactive terminal.");
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const changed = await guideShare(dir, id, question => terminal.question(question), line => console.log(display(line)));
      console.log(changed ? "Scope saved. Verify a new request in the intended session." : "Nothing changed.");
    } finally { terminal.close(); }
    return;
  }
  const report = await shareSnapshot(dir, id);
  const store = await UsageStore.openReadOnly(dir).catch(() => null);
  const loads = new Map<string, number>();
  let recorded = false;
  try {
    if (store && store.version >= 2) {
      for (const row of store.summary({ sinceMs: 0, harness: id, agent, limit: Number.MAX_SAFE_INTEGER })) loads.set(row.folder, Number(row.loads));
      recorded = true;
    }
  } catch { loads.clear(); }
  finally { store?.close(); }
  const skills = report.skills.map(row => ({ ...row, historicalLoads: recorded ? loads.get(row.folder) ?? 0 : null }));
  if (opts.has("--json")) console.log(JSON.stringify({ ...report, skills, historyAgent: agent ?? null, agentAccess: "unverified" }));
  else {
    console.log(`${id} · ${report.scope} · registration scope only. Agent filters can narrow access.`);
    if (agent) console.log("History filtered by reported agent " + agent);
    console.log("Past loads refer to this folder and registration, regardless of revision. They do not prove execution.");
    for (const row of skills) console.log(`${row.allowed ? "in scope" : "excluded"}  ${display(row.folder)}  model=${row.modelInvocable} user=${row.userInvocable} past loads=${row.historicalLoads ?? "unknown"}`);
  }
}

export async function runAccess(args: string[]) {
  try {
    if (args[0] === "--native") await native(args.slice(1));
    else await access(args.slice(1), args[0] === "--share");
    return 0;
  } catch (error) {
    process.stderr.write(display(error instanceof Error ? error.message : "Unavailable") + "\n");
    return 1;
  }
}

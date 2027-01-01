import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const agentPattern = /^[A-Za-z0-9_-]{1,64}$/;
const flags = ["eligible", "disabled", "blockedByAllowlist", "blockedByAgentFilter", "modelVisible"] as const;
type Flag = typeof flags[number];
type CatalogSkill = { name: string; status: "listed" | "eligible" | "blocked" };

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);

export async function openclawCatalog(agent: string, bin = "openclaw"): Promise<{ agent: string; skills: CatalogSkill[] }> {
  if (!agentPattern.test(agent)) throw new Error("openclaw_agent_invalid");
  let stdout: string;
  try {
    ({ stdout } = await run(bin, ["skills", "list", "--agent", agent, "--json"], {
      encoding: "utf8", timeout: 30_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true
    }));
  } catch {
    throw new Error("openclaw_catalog_unavailable");
  }
  let parsed: unknown;
  try {
    const offset = stdout.indexOf("{");
    if (offset < 0) throw new Error("missing json");
    parsed = JSON.parse(stdout.slice(offset));
  } catch {
    throw new Error("openclaw_catalog_invalid");
  }
  if (!record(parsed) || parsed.ok === false || !Array.isArray(parsed.skills)) throw new Error("openclaw_catalog_invalid");
  const names = new Set<string>();
  const skills: CatalogSkill[] = [];
  for (const row of parsed.skills) {
    if (!record(row) || typeof row.name !== "string" || !row.name.trim() || names.has(row.name)) throw new Error("openclaw_catalog_invalid");
    names.add(row.name);
    if (flags.some((flag: Flag) => flag in row && typeof row[flag] !== "boolean")) throw new Error("openclaw_catalog_invalid");
    let status: CatalogSkill["status"] = "listed";
    if (row.eligible === false || row.disabled === true || row.blockedByAllowlist === true || row.blockedByAgentFilter === true || row.modelVisible === false) status = "blocked";
    else if (row.eligible === true && row.disabled === false && row.blockedByAllowlist === false && row.blockedByAgentFilter === false && row.modelVisible === true) status = "eligible";
    skills.push({ name: row.name, status });
  }
  return { agent, skills };
}

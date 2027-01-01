import { isDeepStrictEqual } from "node:util";
import { readRegistry } from "../gateway/registry.js";
import { type Scope, registrationAllow, validAgent, allowOf, readScope, validHarnessId, writeScope, withScopeLock } from "../gateway/scope.js";
import { OwnerVault } from "../vault/skills.js";
import { readStore } from "../vault/type-store.js";
import { folderNamePattern } from "../vault/names.js";

async function snapshot(dir: string, id: string, agent?: string) {
  if (!validHarnessId(id)) throw new Error("Invalid registration ID.");
  if (agent !== undefined && !validAgent(agent)) throw new Error("Invalid agent ID.");
  const entries = (await readRegistry(dir)).filter(entry => entry.id === id);
  if (entries.length !== 1) throw new Error("Missing or ambiguous registration.");
  const entry = entries[0];
  const scope = await readScope(dir, id);
  const parent = registrationAllow(scope);
  const allow = allowOf(scope, agent);
  const vault = new OwnerVault(entry.vault_root, () => readStore(dir));
  await vault.refresh(true);
  if (!vault.scanComplete()) throw new Error("Incomplete vault scan. Check the vault and try again.");
  const rows = vault.skillsForClassification().sort((a, b) => a.folder.localeCompare(b.folder));
  const skills = rows.map(skill => ({
    folder: skill.folder, name: skill.name, registrationAllowed: parent?.(skill) ?? true, allowed: allow?.(skill) ?? true,
    modelInvocable: skill.modelInvocable, userInvocable: skill.userInvocable,
  }));
  const report = { id, host: entry.host, vault: entry.vault_root, scope: scope?.agents ? "agents" : scope ? "selected" : "all", agent, configuredAgents: [...(scope?.agents?.keys() ?? [])], skills };
  return { entry, scope, report, revisions: rows.map(s => [s.hash, s.dir, s.handle]) };
}

export async function shareSnapshot(dir: string, id: string, agent?: string) {
  return (await snapshot(dir, id, agent)).report;
}

export async function guideShare(dir: string, id: string, ask: (prompt: string) => Promise<string>, print: (line: string) => void, agent?: string) {
  const before = await snapshot(dir, id, agent);
  const { skills, host, vault } = before.report;
  print(`${host} · ${id} · ${vault}`);
  if (!agent && before.scope?.agents) throw new Error("Agent selections active. Specify --agent.");
  if (agent) {
    if (host !== "openclaw") throw new Error("This adapter has no verified agent ID. Use separate registrations.");
    print(`Replace the selection for ${agent}. This trusts the agent ID supplied by the harness. Native permissions are unchanged.`);
    if (!before.scope?.agents) print("First agent selection: all other agents and unidentified calls will receive no skills until configured.");
    print("Choose the complete set to keep. Type none to revoke this agent's selection.");
  } else {
    print("This affects everyone using this registration. Native permissions are unchanged.");
    print(before.scope ? "Add folders to the existing scope. Existing folders and categories stay." :
      "Currently all folders are shared. Only selected folders will remain shared, including future revisions.");
  }
  if (!skills.length && !agent) throw new Error("No skills found in this vault.");
  skills.forEach((s, i) => print(`${i + 1}. ${s.folder} [${agent && !s.registrationAllowed ? "outside registration" : s.allowed ? "in scope" : "outside scope"}]${s.modelInvocable ? "" : " [no automatic invocation]"}`));
  const input = (await ask("Choose numbers separated by commas, or Enter to cancel: ")).trim();
  if (!input) return false;
  const chosen = new Set<string>();
  for (const raw of agent && input === "none" ? [] : input.split(",")) {
    const index = Number(raw.trim()) - 1;
    const skill = skills[index];
    if (!/^[1-9]\d*$/.test(raw.trim()) || !skill || !folderNamePattern.test(skill.folder)) throw new Error("Invalid choice.");
    if (agent && !skill.registrationAllowed) throw new Error("Outside the registration scope.");
    if (agent || !before.scope || !skill.allowed) chosen.add(skill.folder);
  }
  let next: Scope;
  if (agent) {
    const agents = new Map(before.scope?.agents);
    agents.set(agent, chosen);
    next = { folders: new Set(before.scope?.folders), categories: new Set(before.scope?.categories),
      all: before.scope?.all ?? !before.scope, agents };
    if (isDeepStrictEqual(before.scope, next)) return false;
    print(`Keep for ${agent}: ${JSON.stringify([...chosen])}`);
    const previous = before.scope?.agents ? [...(before.scope.agents.get(agent) ?? [])] : skills.filter(s => s.allowed).map(s => s.folder);
    print(`Remove for ${agent}: ${JSON.stringify(previous.filter(folder => !chosen.has(folder)))}`);
  } else {
    if (!chosen.size) return false;
    next = { folders: new Set([...(before.scope?.folders ?? []), ...chosen]), categories: new Set(before.scope?.categories) };
    print(`${before.scope ? "Add" : "Keep only"}: ${JSON.stringify([...chosen])}`);
    if (!before.scope) print(`Remove from scope: ${JSON.stringify(skills.filter(s => !chosen.has(s.folder)).map(s => s.folder))}`);
  }
  if (await ask("Type the full registration ID to confirm, or Enter to cancel: ") !== id) return false;
  return save(dir, id, agent, before, next);
}

export async function restoreRegistration(dir: string, id: string, ask: (prompt: string) => Promise<string>, print: (line: string) => void) {
  const before = await snapshot(dir, id);
  const scope = before.scope;
  if (!scope?.agents) throw new Error("No agent selections to restore.");
  print(`Remove all agent selections for ${id}: ${[...scope.agents.keys()].join(", ")}`);
  print("All callers, including unidentified ones, will regain the registration scope.");
  print(scope.all ? "Restore the whole vault, including future skills." :
    JSON.stringify({ folders: [...scope.folders], categories: [...scope.categories] }));
  if (await ask("Type the full registration ID to restore, or Enter to cancel: ") !== id) return false;
  return save(dir, id, undefined, before, scope.all ? null : { folders: scope.folders, categories: scope.categories });
}

async function save(dir: string, id: string, agent: string | undefined, before: Awaited<ReturnType<typeof snapshot>>, next: Scope | null) {
  return withScopeLock(dir, id, async () => {
    if (!isDeepStrictEqual(before, await snapshot(dir, id, agent))) throw new Error("Registration, scope or vault changed. Start again.");
    await writeScope(dir, id, next);
    if (!isDeepStrictEqual(await readScope(dir, id), next)) throw new Error("Scope changed during verification. Check access again.");
    return true;
  });
}

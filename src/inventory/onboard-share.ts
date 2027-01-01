import { isDeepStrictEqual } from "node:util";
import { readRegistry } from "../gateway/registry.js";
import { allowOf, readScope, validHarnessId, writeScope, withScopeLock } from "../gateway/scope.js";
import { OwnerVault } from "../vault/skills.js";
import { readStore } from "../vault/type-store.js";
import { folderNamePattern } from "../vault/names.js";

async function snapshot(dir: string, id: string) {
  if (!validHarnessId(id)) throw new Error("Invalid registration ID.");
  const entries = (await readRegistry(dir)).filter(entry => entry.id === id);
  if (entries.length !== 1) throw new Error("Missing or ambiguous registration.");
  const entry = entries[0];
  const scope = await readScope(dir, id);
  const allow = allowOf(scope);
  const vault = new OwnerVault(entry.vault_root, () => readStore(dir));
  await vault.refresh(true);
  if (!vault.scanComplete()) throw new Error("Incomplete vault scan. Check the vault and try again.");
  const rows = vault.skillsForClassification().sort((a, b) => a.folder.localeCompare(b.folder));
  const skills = rows.map(skill => ({
    folder: skill.folder, name: skill.name, allowed: allow?.(skill) ?? true,
    modelInvocable: skill.modelInvocable, userInvocable: skill.userInvocable,
  }));
  const report = { id, host: entry.host, vault: entry.vault_root, scope: scope ? "selected" : "all", skills };
  return { entry, scope, report, revisions: rows.map(s => [s.hash, s.dir, s.handle]) };
}

export async function shareSnapshot(dir: string, id: string) {
  return (await snapshot(dir, id)).report;
}

export async function guideShare(dir: string, id: string, ask: (prompt: string) => Promise<string>, print: (line: string) => void) {
  const before = await snapshot(dir, id);
  const { skills, host, vault } = before.report;
  print(`${host} · ${id} · ${vault}`);
  print("This affects everyone using this registration. Native permissions are unchanged.");
  print(before.scope ? "Add folders to the existing scope. Existing folders and categories stay." :
    "Currently all folders are shared. Only selected folders will remain shared, including future revisions.");
  if (!skills.length) throw new Error("No skills found in this vault.");
  skills.forEach((s, i) => print(`${i + 1}. ${s.folder} [${s.allowed ? "in scope" : "outside scope"}]${s.modelInvocable ? "" : " [no automatic invocation]"}`));
  const input = (await ask("Choose numbers separated by commas, or Enter to cancel: ")).trim();
  if (!input) return false;
  const chosen = new Set<string>();
  for (const raw of input.split(",")) {
    const index = Number(raw.trim()) - 1;
    const skill = skills[index];
    if (!/^[1-9]\d*$/.test(raw.trim()) || !skill || !folderNamePattern.test(skill.folder)) throw new Error("Invalid choice.");
    if (!before.scope || !skill.allowed) chosen.add(skill.folder);
  }
  if (!chosen.size) return false;
  const next = {
    folders: new Set([...(before.scope?.folders ?? []), ...chosen]),
    categories: new Set(before.scope?.categories),
  };
  print(`${before.scope ? "Add" : "Keep only"}: ${JSON.stringify([...chosen])}`);
  if (!before.scope) print(`Remove from scope: ${JSON.stringify(skills.filter(s => !chosen.has(s.folder)).map(s => s.folder))}`);
  if (await ask("Type the full registration ID to confirm, or Enter to cancel: ") !== id) return false;
  return withScopeLock(dir, id, async () => {
    if (!isDeepStrictEqual(before, await snapshot(dir, id))) throw new Error("Registration, scope or vault changed. Start again.");
    await writeScope(dir, id, next);
    if (!isDeepStrictEqual(await readScope(dir, id), next)) throw new Error("Scope changed during verification. Check access again.");
    return true;
  });
}

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "./skills.js";
import { shortcutName } from "./skill-name.js";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

type Source = { kind: "local"; value: string } | { kind: "skills" | "clawhub"; value: string };
type Options = { source: Source; root: string; skill?: string; apply: boolean };

function parse(args: string[]): Options {
  const [raw, ...rest] = args;
  if (!raw) throw new Error("Usage: import SOURCE --vault-root PATH [--skill NAME] [--apply]");
  let source: Source;
  if (raw.startsWith("skills:")) {
    const value = raw.slice(7);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) || value.split("/").some((part) => part === ".." || part.startsWith("-"))) throw new Error("Expected skills:owner/repository");
    source = { kind: "skills", value };
  } else if (raw.startsWith("clawhub:")) {
    const value = raw.slice(8);
    if (!/^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) throw new Error("Invalid ClawHub skill slug");
    source = { kind: "clawhub", value };
  } else source = { kind: "local", value: path.resolve(raw) };

  let root = "";
  let skill: string | undefined;
  let apply = false;
  const seen = new Set<string>();
  for (let i = 0; i < rest.length; i++) {
    if (seen.has(rest[i])) throw new Error("Duplicate option: " + rest[i]);
    seen.add(rest[i]);
    if (rest[i] === "--vault-root") {
      const value = rest[++i];
      if (!value || value.startsWith("--")) throw new Error("--vault-root requires a path");
      root = path.resolve(value);
    } else if (rest[i] === "--skill") {
      skill = rest[++i];
      if (!skill || skill.startsWith("--")) throw new Error("--skill requires a name");
    }
    else if (rest[i] === "--apply") apply = true;
    else throw new Error(`Unknown option: ${rest[i]}`);
  }
  if (!root || !path.isAbsolute(root)) throw new Error("--vault-root PATH is required");
  if (skill && !/^[a-z0-9][a-z0-9._-]*$/i.test(skill)) throw new Error("Invalid skill name");
  return { source, root, ...(skill ? { skill } : {}), apply };
}

async function skillsIn(folder: string, selected?: string): Promise<Array<{ name: string; folder: string }>> {
  const entries = await fs.readdir(folder, { withFileTypes: true });
  const found: Array<{ name: string; folder: string }> = [];
  if (entries.some((entry) => entry.name === "SKILL.md" && entry.isFile())) {
    found.push({ name: path.basename(folder), folder });
  } else {
    if (entries.length > 1 && !selected) throw new Error("Import one skill at a time with --skill NAME");
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || (selected && entry.name !== selected)) continue;
      const child = path.join(folder, entry.name);
      try {
        const stat = await fs.lstat(path.join(child, "SKILL.md"));
        if (stat.isFile() && !stat.isSymbolicLink()) found.push({ name: entry.name, folder: child });
      } catch { continue; }
    }
  }
  return selected ? found.filter((item) => item.name === selected) : found;
}

async function validate(folder: string, name: string): Promise<string> {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new Error(`Invalid skill folder name: ${name}`);
  const stat = await fs.lstat(folder);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Skill must be a real directory: ${name}`);
  const file = await fs.lstat(path.join(folder, "SKILL.md"));
  if (!file.isFile() || file.isSymbolicLink()) throw new Error(`Missing regular SKILL.md: ${name}`);
  async function checkTree(current: string): Promise<void> {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`Symlinks are not allowed in imported skills: ${name}`);
      if (entry.isDirectory()) await checkTree(target);
      else if (!entry.isFile()) throw new Error("Unsupported resource: " + entry.name);
    }
  }
  await checkTree(folder);
  const body = await fs.readFile(path.join(folder, "SKILL.md"), "utf8");
  if (!body.trim() || !/^---\s*\n[\s\S]*?\n---(?:\s*\n|$)/.test(body)) throw new Error(`SKILL.md needs non-empty YAML frontmatter: ${name}`);
  const meta = parseFrontmatter(body);
  if (!meta.name || !shortcutName("$" + meta.name) || !meta.description?.trim()) throw new Error("Expected skill name and description in frontmatter");
  return meta.name;
}

async function fetchSkill(source: Source, stage: string, skill?: string) {
  const home = path.join(stage, "home");
  await fs.mkdir(home);
  const env = {
    PATH: process.env.PATH, HOME: home, CODEX_HOME: path.join(home, ".codex"),
    XDG_CONFIG_HOME: path.join(home, ".config"), DISABLE_TELEMETRY: "1", GIT_TERMINAL_PROMPT: "0",
  };
  const options = { cwd: stage, env, timeout: 120_000 };
  if (source.kind === "skills") {
    if (!skill) throw new Error("Choose one repository skill with --skill NAME");
    await execFileAsync("npx", ["--yes", "skills@1.10.1", "add", source.value, "--agent", "codex", "--global", "--copy", "--yes", "--skill", skill], options);
    return path.join(home, ".agents", "skills");
  }
  await execFileAsync("npx", ["--yes", "clawhub@0.28.0", "--workdir", stage, "--dir", "skills", "install", source.value], options);
  const dir = path.join(stage, "skills");
  if (source.value.startsWith("@")) return path.join(dir, source.value.split("/")[0]);
  const owners = (await fs.readdir(dir)).filter(n => n.startsWith("@"));
  return owners.length === 1 ? path.join(dir, owners[0]) : dir;
}

export async function importSkill(args: string[]) {
  const { source, root, skill, apply } = parse(args);
  const preview = { schema_version: "thehivecomb.import.v1", status: "preview", source, vault_root: root, skill: skill ?? null, requires_apply: true };
  if (!apply && source.kind !== "local") return preview;
  const stage = apply ? await fs.mkdtemp(path.join(await fs.realpath(root), ".thehivecomb-import-")) : undefined;
  try {
    const input = source.kind === "local" ? source.value : await fetchSkill(source, stage!, skill);
    const candidates = await skillsIn(input, skill);
    if (!candidates.length) throw new Error("No matching skill with SKILL.md found");
    if (candidates.length !== 1) throw new Error("Import one skill at a time with --skill NAME");
    const item = candidates[0];
    const name = await validate(item.folder, item.name);
    if (!stage) return { ...preview, skills: [name] };
    const staged = path.join(stage, "publish");
    const origin = await fs.realpath(item.folder);
    if (stage.startsWith(origin + path.sep)) throw new Error("Vault must be outside the source skill");
    await fs.cp(origin, staged, { recursive: true, dereference: false, errorOnExist: true, force: false });
    if (await validate(staged, name) !== name) throw new Error("Skill changed during import");
    const destination = path.join(path.dirname(stage), name);
    try {
      await fs.mkdir(destination);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") throw new Error("Destination already exists: " + name);
      throw error;
    }
    const moved: string[] = [];
    try {
      const entries = await fs.readdir(staged);
      for (const entry of [...entries.filter(e => e !== "SKILL.md"), "SKILL.md"]) {
        const target = path.join(destination, entry);
        await fs.rename(path.join(staged, entry), target);
        moved.push(target);
      }
    } catch (error) {
      for (const target of moved) await fs.rename(target, path.join(staged, path.basename(target))).catch(() => undefined);
      await fs.rmdir(destination).catch(() => undefined);
      throw error;
    }
    return { schema_version: preview.schema_version, status: "imported", vault_root: root, skills: [name] };
  } finally {
    if (stage) await fs.rm(stage, { recursive: true, force: true });
  }
}

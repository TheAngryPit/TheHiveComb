import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { isRecord, isSplit, type Skill, type Split, type Suite, type Task } from "./types.js";

/** Where the suite that ships with the package lives, whether this runs from the source tree or from dist. */
export const shippedSuiteDir = (name = "v1") => path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "bench", "suite", name);

/** The text below the frontmatter of a SKILL.md, or null when the frontmatter is missing or unfinished. */
export function splitSkill(text: string): { meta: Record<string, unknown>; body: string } | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return null;
  const meta: unknown = parseYaml(match[1] ?? "");
  return isRecord(meta) ? { meta, body: (match[2] ?? "").trim() } : null;
}

async function loadSkills(dir: string): Promise<Skill[]> {
  const entries = (await fs.readdir(path.join(dir, "skills"), { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const skills: Skill[] = [];
  for (const folder of entries) {
    const file = path.join(dir, "skills", folder, "SKILL.md");
    const parsed = splitSkill(await fs.readFile(file, "utf8"));
    if (!parsed) throw new Error(`${file}: frontmatter is missing or is not a mapping`);
    const { name, description } = parsed.meta;
    if (name !== folder) throw new Error(`${file}: name must equal its folder (${folder})`);
    if (typeof description !== "string" || description.trim() === "") throw new Error(`${file}: description is missing`);
    if (parsed.body === "") throw new Error(`${file}: the skill has no body`);
    skills.push({ name: folder, description: description.trim(), body: parsed.body, dir: path.join(dir, "skills", folder) });
  }
  return skills;
}

function parseTask(line: string, where: string, skillNames: Set<string>): Task {
  const row: unknown = JSON.parse(line);
  if (!isRecord(row)) throw new Error(`${where}: not an object`);
  const { id, prompt, target, split } = row;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw new Error(`${where}: id must be a short plain string`);
  if (typeof prompt !== "string" || prompt.trim() === "") throw new Error(`${where}: prompt is missing`);
  if (!(target === null || typeof target === "string")) throw new Error(`${where}: target must be a skill name or null`);
  if (target !== null && !skillNames.has(target)) throw new Error(`${where}: target ${target} is not a skill in the suite`);
  if (!isSplit(split)) throw new Error(`${where}: split must be dev or test`);
  return { id, prompt, target, split };
}

/** Reads a suite directory (skills/<name>/SKILL.md and tasks.jsonl) and checks its shape; whether it is fit to publish is suiteProblems. */
export async function loadSuite(dir: string): Promise<Suite> {
  const skills = await loadSkills(dir);
  const names = new Set(skills.map((skill) => skill.name));
  const lines = (await fs.readFile(path.join(dir, "tasks.jsonl"), "utf8")).split("\n").filter((line) => line.trim() !== "");
  const tasks = lines.map((line, index) => parseTask(line, `tasks.jsonl line ${index + 1}`, names));
  const seen = new Set<string>();
  for (const task of tasks) {
    if (seen.has(task.id)) throw new Error(`tasks.jsonl: duplicate task id ${task.id}`);
    seen.add(task.id);
  }
  return { name: path.basename(dir), dir, skills, tasks };
}

/** The pre-registered rules of suite v1: size, share of no-target tasks, and prompts that never give the answer away. */
export function suiteProblems(suite: Suite): string[] {
  const problems: string[] = [];
  if (suite.skills.length < 40 || suite.skills.length > 100) problems.push(`the suite has ${suite.skills.length} skills; a suite needs 40 to 100`);
  for (const split of ["dev", "test"] as const) {
    const tasks = suite.tasks.filter((task) => task.split === split);
    if (tasks.length === 0) problems.push(`no ${split} tasks`);
    else if (tasks.filter((task) => task.target === null).length * 4 < tasks.length) problems.push(`fewer than 25% of ${split} tasks have no target`);
  }
  if (suite.tasks.filter((task) => task.target === null).length * 4 < suite.tasks.length) problems.push("fewer than 25% of all tasks have no target");
  for (const task of suite.tasks) {
    const lower = task.prompt.toLowerCase();
    if (/\bskills?\b|\bvault\b|thehivecomb|\bmcp\b/.test(lower)) problems.push(`task ${task.id} mentions skills, a vault or the product`);
    for (const skill of suite.skills) if (lower.includes(skill.name)) problems.push(`task ${task.id} contains the skill name ${skill.name}`);
  }
  return problems;
}

export const selectTasks = (suite: Suite, split: Split | "all", ids: string[] | null): Task[] =>
  suite.tasks.filter((task) => (split === "all" || task.split === split) && (ids === null || ids.includes(task.id)));

/** The tasks a run was made with, as it copied them into its own directory: a report needs the targets, and records do not carry them. */
export async function readTasks(file: string): Promise<Task[]> {
  const lines = (await fs.readFile(file, "utf8")).split("\n").filter((line) => line.trim() !== "");
  return lines.map((line, index) => {
    const row: unknown = JSON.parse(line);
    const target = isRecord(row) ? row.target : undefined;
    return parseTask(line, `${file} line ${index + 1}`, new Set(typeof target === "string" ? [target] : []));
  });
}

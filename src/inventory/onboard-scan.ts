import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Source } from './onboard-roots.js';

type Binding = Source;
type Skill = { name: string; bindings: Binding[] };
type Root = Source & { status: 'ok' | 'missing' | 'unreadable' | 'partial' };

const MAX_DEPTH = 8;
const MAX_ENTRIES = 10_000;
const ignored = new Set(['node_modules', 'vendor', '__pycache__']);
const missing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

export async function scanOnboard(sources: Source[]): Promise<{ skills: Skill[]; roots: Root[]; warnings: string[] }> {
  const roots: Root[] = [];
  const warnings: string[] = [];
  const skills = new Map<string, Skill>();
  const aliases: Array<{ source: Source; root: Root; alias: string }> = [];

  function warn(root: Root, message: string) {
    root.status = 'partial';
    warnings.push(message);
  }
  function bind(key: string, name: string, source: Source, observed: string) {
    let skill = skills.get(key);
    if (!skill) {
      skill = { name, bindings: [] };
      skills.set(key, skill);
    }
    if (!skill.bindings.some((binding) => binding.harness === source.harness && binding.scope === source.scope && binding.path === observed)) {
      skill.bindings.push({ harness: source.harness, scope: source.scope, path: observed });
    }
  }

  for (const source of sources) {
    const root: Root = { ...source, status: 'ok' };
    roots.push(root);
    const sourcePath = path.resolve(source.path);
    let rootStat;
    try {
      rootStat = await fs.stat(sourcePath);
    } catch (error) {
      root.status = missing(error) ? 'missing' : 'unreadable';
      if (root.status === 'unreadable') warnings.push(`Cannot inspect root ${sourcePath}`);
      continue;
    }
    if (!rootStat.isDirectory()) {
      root.status = 'unreadable';
      warnings.push(`Root is not a directory: ${sourcePath}`);
      continue;
    }
    let count = 0;
    let exhausted = false;
    async function walk(dir: string, depth: number): Promise<void> {
      if (exhausted) return;
      let marker;
      try {
        marker = await fs.lstat(path.join(dir, 'SKILL.md'));
      } catch (error) {
        if (!missing(error)) { warn(root, `Cannot inspect skill marker in ${dir}`); return; }
      }
      if (marker?.isSymbolicLink()) {
        warn(root, `Linked skill marker not followed: ${path.join(dir, 'SKILL.md')}`);
        return;
      }
      if (marker?.isFile()) {
        try {
          bind(await fs.realpath(dir), path.basename(dir), source, dir);
        } catch { warn(root, `Cannot resolve skill directory ${dir}`); }
        return;
      }
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        warn(root, `Cannot read directory ${dir}`);
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (exhausted) break;
        if (entry.name.startsWith('.') || ignored.has(entry.name)) continue;
        if (++count > MAX_ENTRIES) { exhausted = true; warn(root, `Entry limit reached for ${sourcePath}`); return; }
        const child = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) {
          aliases.push({ source, root, alias: child });
        } else if (entry.isDirectory()) {
          if (depth >= MAX_DEPTH) warn(root, `Depth limit reached at ${child}`);
          else await walk(child, depth + 1);
        }
      }
    }
    await walk(sourcePath, 0);
  }
  for (const { source, root, alias } of aliases) {
    try {
      const target = await fs.realpath(alias);
      const skill = skills.get(target);
      if (skill) {
        bind(target, skill.name, source, alias);
        continue;
      }
      if (!(await fs.lstat(target)).isDirectory()) continue;
      const marker = await fs.lstat(path.join(target, 'SKILL.md')).catch(error => {
        if (!missing(error)) throw error;
      });
      if (marker?.isFile()) bind(target, path.basename(alias), source, alias);
      else warn(root, `Unresolved skill link ${alias}`);
    } catch { warn(root, `Unresolved link ${alias}`); }
  }
  return { skills: [...skills.values()], roots, warnings };
}

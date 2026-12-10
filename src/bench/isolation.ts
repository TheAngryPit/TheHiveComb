import { promises as fs } from "node:fs";
import path from "node:path";

const markers = ["CLAUDE.md", "AGENTS.md", ".claude", ".codex", ".mcp.json", ".git"];

const present = (file: string) => fs.lstat(file).then(() => true, () => false);

/** Walks from a work directory up to the root and names the first instruction file, host config or repository a host would pick up there, or null. */
export async function isolationProblem(dir: string): Promise<string | null> {
  let current = await fs.realpath(dir);
  for (;;) {
    for (const marker of markers) {
      const found = path.join(current, marker);
      if (await present(found)) return `${found} sits above the work directory ${dir}, and the host would read it. Point TMPDIR at a folder that has none of ${markers.join(", ")} above it.`;
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

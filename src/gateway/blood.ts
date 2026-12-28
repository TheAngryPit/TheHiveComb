import { promises as fs } from "node:fs";
import path from "node:path";
import { readRegistry } from "./registry.js";

export async function serveBlood(dir: string, port: number): Promise<never> {
  const gateway = await fs.realpath(dir);
  const entries = await readRegistry(dir);
  if (!entries.length) throw new Error("blood_enrollment_required");
  for (const entry of entries) {
    const vault = await fs.realpath(entry.vault_root);
    const relative = path.relative(path.dirname(gateway), vault);
    if (vault !== entry.vault_root || vault === gateway || !relative || relative === ".." || relative.startsWith("../") || path.dirname(gateway) === "/") {
      throw new Error("blood_vault_outside_profile");
    }
  }
  const binary = path.resolve(import.meta.dirname, "../../../bin/comb-gateway");
  const file = await fs.lstat(binary).catch(() => null);
  if (!file?.isFile() || !(file.mode & 0o111) || (file.mode & 0o022) || !process.execve) throw new Error("blood_runtime_unavailable");
  const args = [binary, "v2", "gateway", "serve", "--owner-vault", "--gateway-dir", gateway, "--port", String(port), "--json"];
  process.execve(binary, args, process.env);
  throw new Error("blood_exec_failed");
}

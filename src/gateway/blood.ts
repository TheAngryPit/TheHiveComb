import { promises as fs } from "node:fs";
import path from "node:path";
import { trustedAccountHome } from "../home.js";
import { scanRegistry } from "./registry.js";
import type { InstallResult } from "./install-common.js";

const executable = path.resolve(import.meta.dirname, "../../../bin/comb-gateway");
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const bloodPluginSafe = (result: InstallResult): boolean =>
  (result.status === "ok" && (result.reason === "plugin_current" || result.reason === "plugin_held")) || (result.status === "blocked" && result.reason === "not_installed");

function loopback(value: unknown, paths = false): boolean {
  if (typeof value !== "string") return false;
  if (/[^\x21-\x7e]|[\\#?]/.test(value)) return false;
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})(\/[^?#]*)?\/*$/.exec(value);
  return !!match && Number(match[1]) > 0 && Number(match[1]) <= 65535 && (paths || !match[2] || /^\/*$/.test(match[2]));
}

function below(root: string, child: string): boolean {
  return root !== "/" && child.startsWith(root + "/");
}

async function ownerHomeVault(gateway: string, vault: string): Promise<boolean> {
  const home = trustedAccountHome();
  if (!home) return false;
  if (!below(home, gateway) || !below(home, vault) || below(vault, gateway) || below(gateway, vault)) return false;
  for (let dir = vault; ; dir = path.dirname(dir)) {
    const stat = await fs.lstat(dir).catch(() => null);
    if (!stat?.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o022)) return false;
    if (dir === home) return true;
  }
}

async function providerKey(dir: string, file: unknown): Promise<boolean> {
  if (typeof file !== "string" || !path.isAbsolute(file) || path.normalize(file) !== file) return false;
  if (path.dirname(file) === dir) return true;
  const parent = path.dirname(dir);
  if (parent === "/" || path.dirname(file) !== parent || !path.basename(file).endsWith(".key")) return false;
  const folder = await fs.lstat(parent).catch(() => null);
  const key = await fs.lstat(file).catch(() => null);
  return !!folder?.isDirectory() && folder.uid === process.getuid?.() && !(folder.mode & 0o077)
    && !!key?.isFile() && key.uid === process.getuid?.() && !(key.mode & 0o077) && key.nlink === 1;
}

async function providerCompatible(dir: string, stage: "hint" | "preload"): Promise<boolean> {
  let raw: string;
  try {
    const file = path.join(dir, `${stage}.json`);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536 || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) return false;
    raw = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return true;
    return false;
  }
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data)) return false;
    const p = data;
    if ((p.provider ?? "typesafe") !== "typesafe" || !await providerKey(dir, p.key_file)) return false;
    if (p.model !== undefined && (typeof p.model !== "string" || p.model.length > 100 || !/^[A-Za-z0-9._-]+$/.test(p.model))) return false;
    if (p.base_url !== undefined && p.base_url !== "https://api.typesafe.ai" && p.base_url !== "https://api.typesafe.ai/" && !loopback(p.base_url)) return false;
    if (stage === "preload") {
      for (const name of ["compact", "codex", "reuse", "progressive", "portuguese", "shortlist"]) if (name in p && p[name] !== true) return false;
    } else if (p.predict !== undefined) {
      if (!isRecord(p.predict)) return false;
      const predict = p.predict;
      if (!loopback(predict.base_url, true) || typeof predict.model !== "string" || predict.model.length > 200 || !/^[A-Za-z0-9._:/@-]+$/.test(predict.model)) return false;
      if (predict.key_file !== undefined && !await providerKey(dir, predict.key_file)) return false;
    }
    return true;
  } catch { return false; }
}

export async function bloodReadiness(dir: string, binary = executable): Promise<string | null> {
  const file = await fs.lstat(binary).catch(() => null);
  if (!file?.isFile() || !(file.mode & 0o111) || (file.mode & 0o022) || !process.execve) return "blood_runtime_unavailable";
  const gateway = await fs.realpath(dir).catch(() => null);
  if (!gateway) return "blood_enrollment_required";
  const entries = await scanRegistry(dir);
  if (!entries.length) return "blood_enrollment_required";
  for (const entry of entries) {
    if (!entry) return "blood_governed_profile";
    const vault = await fs.realpath(entry.vault_root).catch(() => null);
    if (!vault) return "blood_vault_outside_profile";
    const profile = path.dirname(gateway);
    if (vault !== entry.vault_root || vault === gateway || below(gateway, vault) || below(vault, gateway)
      || (!below(profile, vault) && !await ownerHomeVault(gateway, vault))) {
      return "blood_vault_outside_profile";
    }
  }
  if (!await providerCompatible(gateway, "hint") || !await providerCompatible(gateway, "preload")) return "blood_provider_incompatible";
  return null;
}

export async function serveBlood(dir: string, port: number): Promise<never> {
  const reason = await bloodReadiness(dir);
  if (reason) throw new Error(reason);
  const gateway = await fs.realpath(dir);
  const args = [executable, "v2", "gateway", "serve", "--gateway-dir", gateway, "--port", String(port), "--owner-vault", "--json"];
  process.execve!(executable, args, process.env);
  throw new Error("blood_exec_failed");
}

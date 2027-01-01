import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { version as currentVersion } from "./version.js";

export const releaseKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAII1Qc2uRFK69oTEJA6RbWDNPPo/ZCAIczT/9WDD9SPFJ TheHiveComb-release";
const allowedHosts = new Set(["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);
const maxArchive = 512 * 1024 * 1024;

type Plan = { version: string; asset: string; url: string; current_version: string; automatic_install: false };

export function isReleaseVersion(version: string): boolean {
  return version.length <= 48 && /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-(?:alpha|beta|rc)\.(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*))?)?$/.test(version);
}

export function updatePlan(version: string, platform = process.platform, arch = process.arch, format?: string): Plan {
  if (!isReleaseVersion(version)) throw new Error("invalid_release_version");
  if (format !== undefined && format !== "dmg" && format !== "tar.gz") throw new Error("unsupported_archive_format");
  const macFormat = format ?? (/^0\.1\.0-beta\.[1-7]$/.test(version) ? "tar.gz" : "dmg");
  const target = platform === "darwin" && arch === "arm64" ? `darwin-arm64.${macFormat}` : platform === "linux" && arch === "x64" && (format === undefined || format === "tar.gz") ? "linux-x64.tar.gz" : null;
  if (!target) throw new Error("unsupported_platform");
  const asset = `thehivecomb-${version}-${target}`;
  return { version, asset, url: `https://github.com/TheAngryPit/TheHiveComb/releases/download/v${version}/${asset}`, current_version: currentVersion, automatic_install: false };
}

export async function download(url: string, destination: string, limit: number): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);
  try {
    let next = url;
    let response: Response | undefined;
    for (let redirects = 0; redirects <= 5; redirects++) {
      const parsed = new URL(next);
      if (parsed.protocol !== "https:" || !allowedHosts.has(parsed.hostname) || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) throw new Error("unsafe_download_url");
      response = await fetch(parsed, { redirect: "manual", signal: controller.signal, headers: { "user-agent": "thehivecomb-update" } });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new Error("download_redirect_missing");
        next = new URL(location, parsed).href;
        continue;
      }
      break;
    }
    if (!response || !response.ok || !response.body) throw new Error(`download_failed_${response?.status ?? "unknown"}`);
    const size = Number(response.headers.get("content-length"));
    if (Number.isFinite(size) && size > limit) throw new Error("download_too_large");
    const file = await fs.open(destination, "wx", 0o600);
    const hash = createHash("sha256");
    let bytes = 0;
    try {
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > limit) throw new Error("download_too_large");
        hash.update(chunk);
        await file.writeFile(chunk);
      }
      if (!bytes) throw new Error("download_empty");
      await file.sync();
    } finally { await file.close(); }
    return hash.digest("hex");
  } finally { clearTimeout(timeout); }
}

export async function verifySignature(archive: string, signature: string, signerFile: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("/usr/bin/ssh-keygen", ["-Y", "verify", "-f", signerFile, "-I", "thehivecomb", "-n", "thehivecomb-release", "-s", signature], { stdio: ["pipe", "ignore", "ignore"] });
    const input = createReadStream(archive);
    let settled = false;
    const fail = (error: Error) => { if (!settled) { settled = true; child.kill(); reject(error); } };
    child.once("error", fail);
    child.stdin.once("error", fail);
    input.once("error", fail);
    child.once("close", code => { if (!settled) { settled = true; if (code === 0) resolve(); else reject(new Error("signature_verification_failed")); } });
    input.pipe(child.stdin);
  });
}

export async function runUpdate(args: string[]): Promise<number> {
  if (args.some(arg => /^--(apply|rollback|recover|auto)(=|$)/.test(arg))) return (await import("./update-managed.js")).runManaged(args);
  let version = "";
  let destination: string | undefined;
  let format: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if ((arg === "--version" || arg === "--download" || arg === "--format") && args[i + 1] && !args[i + 1]!.startsWith("--")) {
      const value = args[++i]!;
      if (arg === "--version") { if (version) throw new Error("duplicate_version"); version = value; }
      else if (arg === "--download") { if (destination) throw new Error("duplicate_download"); destination = value; }
      else { if (format) throw new Error("duplicate_format"); format = value; }
    } else throw new Error("usage: thehivecomb update --version <release> [--download <private-directory>] [--format dmg|tar.gz]");
  }
  const plan = updatePlan(version, process.platform, process.arch, format);
  if (!destination) {
    process.stdout.write(JSON.stringify({ status: "preview", ...plan, next: "Pass --download with a private directory to download and verify. Install through your existing channel and follow docs/upgrade.md." }) + "\n");
    return 0;
  }
  const parent = await fs.realpath(destination);
  const info = await fs.stat(parent);
  if (!info.isDirectory() || (typeof process.getuid === "function" && info.uid !== process.getuid()) || (info.mode & 0o022)) throw new Error("download_directory_must_be_private_and_owned");
  const stage = await fs.mkdtemp(path.join(parent, "thehivecomb-update-"));
  const archive = path.join(stage, plan.asset);
  const signature = archive + ".sig";
  const signer = path.join(stage, ".allowed-signers");
  try {
    await fs.writeFile(signer, `thehivecomb ${releaseKey}\n`, { mode: 0o600, flag: "wx" });
    await download(plan.url + ".sig", signature, 64 * 1024);
    const digest = await download(plan.url, archive, maxArchive);
    await verifySignature(archive, signature, signer);
    await fs.unlink(signer);
    process.stdout.write(JSON.stringify({ status: "verified_download", ...plan, archive, signature, sha256: digest, next: "The signature authenticates the bytes, not the requested version. Verify package version and follow docs/upgrade.md. No running installation was changed." }) + "\n");
    return 0;
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
}

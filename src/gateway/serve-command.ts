import { promises as fs } from "node:fs";
import path from "node:path";
import { shellQuote } from "./router-skill.js";

/**
 * The versioned Homebrew path (/opt/homebrew/Cellar/node/26.1.2/bin/node) disappears on the next `brew upgrade`, which would
 * silently stop whatever runs it: the gateway and the hint hooks. A `node` found on PATH that resolves to the same binary survives the upgrade, so it is preferred.
 */
export async function stableNode(): Promise<string> {
  const real = await fs.realpath(process.execPath).catch(() => process.execPath);
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, "node");
    if (await fs.realpath(candidate).then((resolved) => resolved === real, () => false)) return candidate;
  }
  return process.execPath;
}

/** The argv that runs this gateway on this machine; the cli entry defaults to the one this process was started from. */
export async function serveArgs(gatewayDir: string, port: number, cliPath: string = path.resolve(process.argv[1] ?? "")): Promise<string[]> {
  return [await stableNode(), cliPath, "v2", "gateway", "serve", "--gateway-dir", gatewayDir, "--port", String(port), "--json"];
}

export const commandLine = (args: string[]) => args.map(shellQuote).join(" ");

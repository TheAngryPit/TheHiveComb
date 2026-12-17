import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { interactiveSearchDirs, resolveHostBinary } from "../gateway/host-binary.js";
import type { ArmId, HostId } from "./types.js";

export type HostBins = { claude: string | null; codex: string | null; executor: string | null; skillrouter: string | null };

export const hostLabels: Record<HostId, string> = { claude: "Claude Code", codex: "Codex" };

const credentialVars: Record<HostId, string[]> = {
  claude: ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
  codex: ["CODEX_API_KEY", "OPENAI_API_KEY"],
};
const otherVars = ["ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "OPENAI_BASE_URL", "LANG", "LC_ALL", "TERM"];

/** Looks for a command the way a person typing it would: PATH first, then the usual install folders; a flag names it outright. */
export async function findBins(flags: Partial<Record<keyof HostBins, string>>): Promise<HostBins> {
  const find = async (name: string, flag: string | undefined) => {
    if (flag) return (await fs.stat(flag).then((stat) => stat.isFile(), () => false)) ? path.resolve(flag) : null;
    return resolveHostBinary(name, interactiveSearchDirs());
  };
  return {
    claude: await find("claude", flags.claude), codex: await find("codex", flags.codex),
    executor: await find("executor", flags.executor), skillrouter: await find("skill-router", flags.skillrouter),
  };
}

/** Only what a host needs to run and sign in reaches it: never the rest of this shell's environment. */
export function hostEnv(host: HostId, home: string, configDir: string, extraNames: string[], source: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = { HOME: home, PATH: source.PATH ?? "/usr/bin:/bin", TMPDIR: path.join(home, "tmp") };
  for (const name of [...credentialVars[host], ...otherVars, ...extraNames]) {
    const value = source[name];
    if (value !== undefined && value !== "") env[name] = value;
  }
  if (host === "claude") {
    env.CLAUDE_CONFIG_DIR = configDir;
    env.MCP_CONNECTION_NONBLOCKING = "false";
  } else env.CODEX_HOME = configDir;
  return env;
}

export type Auth = { ok: boolean; how: string; next?: string };

export function authFor(host: HostId, source: NodeJS.ProcessEnv, codexAuthFile: string | null): Auth {
  const present = credentialVars[host].find((name) => (source[name] ?? "") !== "");
  if (present) return { ok: true, how: present };
  if (host === "claude" && (source.CLAUDE_CODE_USE_BEDROCK || source.CLAUDE_CODE_USE_VERTEX)) return { ok: true, how: "cloud provider variables" };
  if (host === "codex" && codexAuthFile) return { ok: true, how: `auth file ${codexAuthFile}` };
  return host === "claude"
    ? { ok: false, how: "none", next: "run `claude setup-token`, export the token as CLAUDE_CODE_OAUTH_TOKEN, and run again. The bench never reads your real ~/.claude or keychain." }
    : { ok: false, how: "none", next: "pass --codex-auth-file <path to your auth.json> (it is copied, read-only, into the bench's own CODEX_HOME), or export OPENAI_API_KEY." };
}

export function hostVersion(bin: string, env: Record<string, string>): string | null {
  const run = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 20_000, env });
  const text = `${run.stdout ?? ""}`.trim().split("\n")[0]?.trim();
  return run.status === 0 && text ? text : null;
}

const readOnlyTools = ["Skill", "Read", "Glob", "Grep", "ToolSearch"];
const blockedTools = ["Bash", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Task", "Agent"];

export type TrialCommand = { args: string[] };

/** One planning-only turn: the request and nothing else, edits and shell off where the host allows it. `mcpServers` are the names an arm registered. */
export function trialCommand(host: HostId, prompt: string, options: { model: string | null; workDir: string; mcpServers: string[]; blockedMcpTools?: string[]; maxTurns: number }): TrialCommand {
  if (host === "claude") {
    const allowed = [...readOnlyTools, ...options.mcpServers.map((name) => `mcp__${name}`)];
    return {
      args: [
        "-p", prompt, "--output-format", "stream-json", "--verbose", "--include-hook-events", "--no-session-persistence", "--setting-sources", "user", "--max-turns", String(options.maxTurns),
        "--allowedTools", allowed.join(","), "--disallowedTools", [...blockedTools, ...(options.blockedMcpTools ?? [])].join(","), ...(options.model ? ["--model", options.model] : []),
      ],
    };
  }
  return {
    args: [
      "exec", "--json", "--disable", "apps", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "-c", 'approval_policy="never"', "--cd", options.workDir,
      ...(options.model ? ["--model", options.model] : []), prompt,
    ],
  };
}

export const armCommandNames: Partial<Record<ArmId, string>> = { executor: "executor", skillrouter: "skill-router" };

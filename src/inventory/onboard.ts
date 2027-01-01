import path from "node:path";
import { hostHome } from "../home.js";
import { onboardRoots, type Source } from "./onboard-roots.js";
import { scanOnboard } from "./onboard-scan.js";

const help = `Usage: thehivecomb onboard [--list | --json] [--vault-root <dir>] [--project <dir> | --root <label=skills-dir> ...]
By default, check standard skill directories for this user and active environment.
--project adds project directories. Repeating --root scans only the specified directories.
--vault-root compares a vault alongside those sources without connecting it.
The default scan makes no changes. Other modes:
  onboard --native openclaw --agent <id> [--bin <path>] [--json]
  onboard --native codex [--project <dir>] [--bin <path>] [--json]
  onboard --native pi|pi-roam|hermes|claude --evidence <json-file> [--json]
  onboard --access [--gateway-dir <dir>] [--harness-id <id> [--agent <id> | --history-agent <id>]] [--json]
  onboard --share [--gateway-dir <dir>] --harness-id <id> [--agent <id> | --restore-registration]
Native commands may initialize host state. Sharing changes a registration only after confirmation.
`;

function parse(args: string[]) {
  const roots: Source[] = [];
  let project: string | undefined;
  let vault: string | undefined;
  let json = false;
  let list = false;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === "--json") { json = true; continue; }
    if (flag === "--list") { list = true; continue; }
    const value = args[++i];
    if (!value?.trim() || value.startsWith("--")) return;
    if (flag === "--vault-root" && !vault) {
      vault = path.resolve(value);
    } else if (flag === "--project" && !project && !roots.length) {
      project = path.resolve(value);
    } else if (flag === "--root" && !project) {
      const match = /^([a-zA-Z0-9._-]+)=(.+)$/.exec(value);
      if (!match || !match[2].trim()) return;
      roots.push({ harness: match[1], scope: "explicit", path: path.resolve(match[2]) });
    } else return;
  }
  if (json && list) return;
  const sources = roots.length ? roots : onboardRoots(process.env, hostHome(), project);
  if (vault) sources.push({ harness: "Comb", scope: "vault", path: vault });
  return { json, list, roots: sources, defaults: !roots.length };
}

export function display(value: string) {
  return JSON.stringify(value).slice(1, -1).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "?");
}

export async function runOnboard(args: string[]): Promise<number> {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    process.stdout.write(help);
    return 0;
  }
  if (["--access", "--share", "--native"].includes(args[0])) {
    return (await import("./onboard-access.js")).runAccess(args);
  }
  const options = parse(args);
  if (!options) {
    process.stderr.write(help);
    return 2;
  }
  const result = await scanOnboard(options.roots);
  const { skills, roots, warnings } = result;
  if (options.defaults && !roots.some(root => root.harness === "openclaw")) {
    warnings.push("Invalid OPENCLAW_PROFILE. Skipped OpenClaw. Set OPENCLAW_STATE_DIR to select a state directory.");
  }
  const incomplete = roots.some(root => root.status !== "ok" && (root.status !== "missing" || ["explicit", "vault"].includes(root.scope))) || warnings.length > 0;
  if (options.json) {
    process.stdout.write(JSON.stringify({ access: "unverified", incomplete, ...result }, null, 2) + "\n");
  } else {
    const lines = [
      `${skills.length} skill${skills.length === 1 ? "" : "s"} found on disk${incomplete ? " (incomplete scan)" : ""}.`,
      "Access is unverified. Each host still decides what an agent can use.",
    ];
    const linked = skills.filter(skill => skill.bindings.length > 1).length;
    lines.push(`${linked} with multiple paths or sources. Each folder counts once.`);
    for (const root of roots) {
      if (root.status === "missing" && !["explicit", "vault"].includes(root.scope)) continue;
      const count = skills.filter(skill => skill.bindings.some(binding =>
        binding.harness === root.harness && binding.scope === root.scope &&
        (binding.path === root.path || binding.path.startsWith(root.path + path.sep))
      )).length;
      lines.push(`  ${count}  ${display(root.harness)} [${display(root.scope)}]  ${display(root.path)}  (${root.status})`);
    }
    if (!options.list && skills.length) lines.push("Add --list for names and paths or --json for the full report.");
    for (const skill of options.list ? skills : []) {
      lines.push(display(skill.name));
      for (const binding of skill.bindings) {
        lines.push(`  ${display(binding.harness)} [${display(binding.scope)}]  ${display(binding.path)}`);
      }
    }
    for (const warning of warnings.slice(0, 5)) lines.push("Check: " + display(warning));
    if (warnings.length > 5) lines.push(`${warnings.length - 5} more warnings. Use --json to see all.`);
    if (!skills.length || incomplete) lines.push("For a custom location, run thehivecomb onboard --root dev=/path/to/skills");
    lines.push("Nothing changed. Keep native skills in place. Only connect a vault if every skill in it may be shared with that agent.");
    process.stdout.write(lines.join("\n") + "\n");
  }
  return 0;
}

#!/usr/bin/env node
import { promises as fs } from "node:fs";
import path from "node:path";
import { version } from "./version.js";
import { runInteractiveNpxHandoff } from "./handoff.js";
import { buildInventorySnapshot, defaultRootSpecs, normalizeRootSpec } from "./inventory/index.js";
import { normalizeNativeSecurityEvidenceSpec } from "./inventory/native-security.js";
import type { NativeSecurityEvidenceSpec } from "./inventory/native-security.js";
import { buildProofPack } from "./inventory/proof-pack.js";
import { normalizeProvenanceLedgerSpec } from "./inventory/provenance-ledger.js";
import type { ProvenanceLedgerSpec } from "./inventory/provenance-ledger.js";
import { normalizeSourceManifestSpec } from "./inventory/source-registry.js";
import type { SourceProviderSpec } from "./inventory/source-registry.js";
import type { InventoryRootKind, RootSpec } from "./inventory/types.js";

type ParsedInventoryArgs = {
  json: boolean;
  roots: RootSpec[];
  sourceProviders: SourceProviderSpec[];
  nativeSecurityEvidence: NativeSecurityEvidenceSpec[];
  provenanceLedger?: ProvenanceLedgerSpec;
  includeDefaultRoots: boolean;
};

type ParsedHandoffArgs = ParsedInventoryArgs & {
  command: {
    executable: string;
    args: string[];
    cwd: string;
  };
};

type ParsedProofArgs = ParsedInventoryArgs & {
  outputPath?: string;
};

const rootFlagKinds: Record<string, InventoryRootKind> = {
  "--codex-root": "codex",
  "--agents-root": "agents_shared",
  "--shared-root": "agents_shared",
  "--claude-root": "claude",
  "--project-root": "project",
  "--plugin-root": "plugin_cache",
  "--plugin-cache-root": "plugin_cache",
  "--custom-root": "custom"
};

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;

  if (command === "--version" && rest.length === 0) {
    process.stdout.write(version + "\n");
    return 0;
  }
  if (command === "--help" || command === "-h" || command === "help") {
    process.stdout.write(usage);
    return 0;
  }

  if (command === "advise" || command === "audit" || command === "import") {
    try {
      const result = command === "import"
        ? await (await import("./vault/import.js")).importSkill(rest)
        : await (await import("./vault/advisor.js")).advisor(command, rest);
      process.stdout.write(JSON.stringify(result, null, 2) + "\n");
      return 0;
    } catch (error) {
      process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
      return 1;
    }
  }

  if (command === "update") {
    try { return await (await import("./update.js")).runUpdate(rest); }
    catch (error) { process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n"); return 1; }
  }

  if (command === "onboard") {
    return (await import("./inventory/onboard.js")).runOnboard(rest);
  }

  if (command === "init") {
    const { runInit } = await import("./init.js");
    return runInit(rest);
  }

  if (command === "bench") {
    const { runBench } = await import("./bench/cli.js");
    return runBench(rest);
  }

  if (command === "v2") {
    if (rest[0] === "gateway") {
      const { runGatewayCommand } = await import("./gateway/cli.js");
      return runGatewayCommand(rest.slice(1));
    }
    process.stderr.write(`Unknown v2 command: ${rest[0] ?? "(missing)"}\n`);
    return 1;
  }

  if (command === "inventory") {
    return runInventoryCommand(rest);
  }

  if (command === "handoff") {
    return runHandoffCommand(rest);
  }

  if (command === "proof") {
    return runProofCommand(rest);
  }

  {
    writeUsage(`Unknown command: ${command ?? "(missing)"}`);
    return 2;
  }
}

async function runInventoryCommand(argv: string[]): Promise<number> {
  let parsed: ParsedInventoryArgs;
  try {
    parsed = parseInventoryArgs(argv);
  } catch (error) {
    writeUsage(error instanceof Error ? error.message : String(error));
    return 2;
  }

  if (!parsed.json) {
    writeUsage("inventory currently requires --json");
    return 2;
  }

  const roots = parsed.roots.length > 0 || !parsed.includeDefaultRoots
    ? parsed.roots
    : defaultRootSpecs();

  const snapshot = await buildInventorySnapshot({
    roots,
    sourceProviders: parsed.sourceProviders,
    nativeSecurityEvidence: parsed.nativeSecurityEvidence,
    provenanceLedger: parsed.provenanceLedger
  });
  process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
  return 0;
}

async function runHandoffCommand(argv: string[]): Promise<number> {
  let parsed: ParsedHandoffArgs;
  try {
    parsed = parseHandoffArgs(argv);
  } catch (error) {
    writeUsage(error instanceof Error ? error.message : String(error));
    return 2;
  }

  if (!parsed.json) {
    writeUsage("handoff currently requires --json");
    return 2;
  }

  const roots = parsed.roots.length > 0 || !parsed.includeDefaultRoots
    ? parsed.roots
    : defaultRootSpecs();

  const report = await runInteractiveNpxHandoff({
    roots,
    sourceProviders: parsed.sourceProviders,
    nativeSecurityEvidence: parsed.nativeSecurityEvidence,
    provenanceLedger: parsed.provenanceLedger,
    command: parsed.command
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return 0;
}

async function runProofCommand(argv: string[]): Promise<number> {
  let parsed: ParsedProofArgs;
  try {
    parsed = parseProofArgs(argv);
  } catch (error) {
    writeUsage(error instanceof Error ? error.message : String(error));
    return 2;
  }

  if (!parsed.json) {
    writeUsage("proof currently requires --json");
    return 2;
  }

  const roots = parsed.roots.length > 0 || !parsed.includeDefaultRoots
    ? parsed.roots
    : defaultRootSpecs();

  const snapshot = await buildInventorySnapshot({
    roots,
    sourceProviders: parsed.sourceProviders,
    nativeSecurityEvidence: parsed.nativeSecurityEvidence,
    provenanceLedger: parsed.provenanceLedger
  });
  const proofPack = buildProofPack(snapshot);
  const payload = `${JSON.stringify(proofPack, null, 2)}\n`;
  if (parsed.outputPath) {
    await fs.mkdir(path.dirname(parsed.outputPath), { recursive: true });
    await fs.writeFile(parsed.outputPath, payload, "utf8");
  }
  process.stdout.write(payload);
  return 0;
}

function parseInventoryArgs(argv: string[]): ParsedInventoryArgs {
  const roots: RootSpec[] = [];
  const sourceProviders: SourceProviderSpec[] = [];
  const nativeSecurityEvidence: NativeSecurityEvidenceSpec[] = [];
  let provenanceLedger: ProvenanceLedgerSpec | undefined;
  let json = false;
  let includeDefaultRoots = true;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--json") {
      json = true;
      continue;
    }

    if (arg === "--no-default-roots") {
      includeDefaultRoots = false;
      continue;
    }

    if (arg === "--source-manifest") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--source-manifest requires a [provider-id=]<path> value");
      }
      sourceProviders.push(normalizeSourceManifestSpec(value));
      index += 1;
      continue;
    }

    if (arg === "--native-security-evidence") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--native-security-evidence requires a path value");
      }
      nativeSecurityEvidence.push(normalizeNativeSecurityEvidenceSpec(value));
      index += 1;
      continue;
    }

    if (arg === "--provenance-ledger") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--provenance-ledger requires a path value");
      }
      provenanceLedger = normalizeProvenanceLedgerSpec(value);
      index += 1;
      continue;
    }

    const kind = rootFlagKinds[arg];
    if (kind) {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`${arg} requires a path value`);
      }
      roots.push(normalizeRootSpec(kind, value));
      index += 1;
      continue;
    }

    throw new Error(`Unknown inventory option: ${arg}`);
  }

  return { json, roots, sourceProviders, nativeSecurityEvidence, provenanceLedger, includeDefaultRoots };
}

function parseProofArgs(argv: string[]): ParsedProofArgs {
  const inventoryArgs: string[] = [];
  let outputPath: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--output") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--output requires a path value");
      }
      outputPath = path.resolve(value);
      index += 1;
      continue;
    }
    inventoryArgs.push(arg);
  }

  return {
    ...parseInventoryArgs(inventoryArgs),
    outputPath
  };
}

function parseHandoffArgs(argv: string[]): ParsedHandoffArgs {
  const roots: RootSpec[] = [];
  const sourceProviders: SourceProviderSpec[] = [];
  const nativeSecurityEvidence: NativeSecurityEvidenceSpec[] = [];
  let provenanceLedger: ProvenanceLedgerSpec | undefined;
  let json = false;
  let includeDefaultRoots = true;
  let commandExecutable: string | undefined;
  const commandArgs: string[] = [];
  let commandCwd = process.cwd();

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--json") {
      json = true;
      continue;
    }

    if (arg === "--no-default-roots") {
      includeDefaultRoots = false;
      continue;
    }

    if (arg === "--npx-command") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--npx-command requires an executable value");
      }
      commandExecutable = value;
      index += 1;
      continue;
    }

    if (arg === "--npx-arg") {
      const value = argv[index + 1];
      if (!value) {
        throw new Error("--npx-arg requires a value");
      }
      if (value === "-y" || value === "--all") {
        throw new Error(`Forbidden prompt automation flag: ${value}`);
      }
      commandArgs.push(value);
      index += 1;
      continue;
    }

    if (arg === "--npx-cwd") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--npx-cwd requires a path value");
      }
      commandCwd = value;
      index += 1;
      continue;
    }

    if (arg === "--source-manifest") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--source-manifest requires a [provider-id=]<path> value");
      }
      sourceProviders.push(normalizeSourceManifestSpec(value));
      index += 1;
      continue;
    }

    if (arg === "--native-security-evidence") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--native-security-evidence requires a path value");
      }
      nativeSecurityEvidence.push(normalizeNativeSecurityEvidenceSpec(value));
      index += 1;
      continue;
    }

    if (arg === "--provenance-ledger") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--provenance-ledger requires a path value");
      }
      provenanceLedger = normalizeProvenanceLedgerSpec(value);
      index += 1;
      continue;
    }

    const kind = rootFlagKinds[arg];
    if (kind) {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`${arg} requires a path value`);
      }
      roots.push(normalizeRootSpec(kind, value));
      index += 1;
      continue;
    }

    throw new Error(`Unknown handoff option: ${arg}`);
  }

  const executable = commandExecutable ?? "npx";
  const args = commandExecutable ? commandArgs : ["skills", ...commandArgs];
  return {
    json,
    roots,
    sourceProviders,
    nativeSecurityEvidence,
    provenanceLedger,
    includeDefaultRoots,
    command: {
      executable,
      args,
      cwd: commandCwd
    }
  };
}

const usage = [
  "Usage: thehivecomb onboard [--list | --json] [--vault-root <dir>] [--project <dir> | --root <label=skills-dir> ...]",
  "         Find existing skill folders locally without starting a gateway or changing access.",
  "       thehivecomb onboard --native <host> | --access | --share (see onboard --help)",
  "       thehivecomb init [--dry-run] [--json] [--vault-root <dir>] [--gateway-dir <dir>] [--port <n>]",
  "         Start the gateway, make a sample vault if you have none, connect Claude Code and Codex, and prove a skill loads.",
  "       thehivecomb advise <query> [--native-root <dir>] [--vault-root <dir>]",
  "       thehivecomb audit [--native-root <dir>] [--vault-root <dir>]",
  "         Choose at least one root. Advice and audit are read-only.",
  "       thehivecomb --version",
  "       thehivecomb update --apply <managed-dir> --version <release> [--archive <signed-file>]",
  "       thehivecomb update --auto <managed-dir> --channel beta|stable",
  "       thehivecomb update --rollback <managed-dir> | --recover <managed-dir>",
  "       thehivecomb update --version <release> [--download <private-directory>] [--format dmg|tar.gz]",
  "         Preview or download a signed release. Installation remains a separate step.",
  "       thehivecomb import <folder|skills:owner/repo|clawhub:slug> --vault-root <dir> [--skill <name>] [--apply]",
  "         Preview by default. Only --apply may fetch or write a skill.",
  "       thehivecomb bench doctor | run | report <run-dir> | suite",
  "         Measure whether an agent finds and loads the right skill, across ways of serving the same skills: run `thehivecomb bench --help`.",
  "       thehivecomb v2 gateway <operation> --gateway-dir <dir> --json [flags]",
  "         serve, autostart, install, uninstall, enroll and more: run `thehivecomb v2 gateway --help`.",
  "       thehivecomb inventory --json [--no-default-roots] [--source-manifest [provider-id=]<path>] [--native-security-evidence <path>] [--provenance-ledger <path>] [--codex-root <path>] [--agents-root <path>] [--claude-root <path>] [--project-root <path>] [--plugin-root <path>] [--custom-root [label=]<path>]",
  "       thehivecomb handoff --json [inventory root/evidence flags] [--npx-command <executable>] [--npx-arg <arg>] [--npx-cwd <path>]",
  "       thehivecomb proof --json [inventory root/evidence flags] [--output <path>]",
  "",
].join("\n");

function writeUsage(message: string): void {
  process.stderr.write(`${message}\n\n${usage}`);
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });

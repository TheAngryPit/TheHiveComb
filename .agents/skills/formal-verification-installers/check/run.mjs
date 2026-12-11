import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const baselineFile = path.join(here, "baseline.json");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

if (flag("--worker")) {
  const { sweep } = await import("./explore.mjs");
  const result = await sweep({ hostName: option("--worker"), shard: Number(option("--shard")), shards: Number(option("--shards")), level2: flag("--level2") });
  process.stdout.write(`${JSON.stringify(result)}\n`, () => process.exit(0));
  await new Promise(() => undefined);
}

const hosts = option("--host") ? [option("--host")] : ["claude", "codex"];
const level2 = !flag("--quick");
const shards = Math.max(1, Math.min(Number(option("--shards") ?? os.availableParallelism()), 12));

if (!flag("--no-build")) {
  const built = spawnSync("npm", ["run", "build", "--silent"], { cwd: repo, encoding: "utf8" });
  if (built.status !== 0) {
    process.stderr.write(`build failed, so nothing was checked:\n${built.stdout}${built.stderr}`);
    process.exit(2);
  }
}

const runWorker = (host, shard) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--worker", host, "--shard", String(shard), "--shards", String(shards), ...(level2 ? ["--level2"] : [])], { cwd: repo, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stderr.on("data", (chunk) => { err += chunk; });
  child.on("close", (code) => {
    if (code !== 0) reject(new Error(`worker ${host}#${shard} exited ${code}\n${err}`));
    else resolve(JSON.parse(out.trim().split("\n").at(-1)));
  });
});

const started = Date.now();
const results = await Promise.all(hosts.flatMap((host) => Array.from({ length: shards }, (_, shard) => runWorker(host, shard).catch((error) => ({ failed: error.message })))));
const crashedWorkers = results.filter((entry) => entry.failed);
if (crashedWorkers.length > 0) {
  process.stderr.write(`${crashedWorkers.map((entry) => entry.failed).join("\n")}\n`);
  process.exit(2);
}

const merged = new Map();
let runs = 0;
const errors = [];
for (const result of results) {
  runs += result.runs;
  errors.push(...result.errors);
  for (const finding of result.findings) {
    const known = merged.get(finding.signature);
    if (known) {
      known.count += finding.count;
      for (const op of finding.ops) if (!known.ops.includes(op) && known.ops.length < 12) known.ops.push(op);
    } else merged.set(finding.signature, finding);
  }
}

const baseline = fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, "utf8")).known : [];
const knownSignatures = new Set(baseline.map((entry) => entry.signature));
const fresh = [...merged.values()].filter((finding) => !knownSignatures.has(finding.signature));
const stale = flag("--host") || flag("--quick") ? [] : baseline.filter((entry) => !merged.has(entry.signature));
const known = [...merged.values()].filter((finding) => knownSignatures.has(finding.signature));

const show = (finding) => {
  const example = finding.example;
  if (flag("--brief")) return `  [${finding.count}] ${finding.signature}`;
  const lines = [`  ${finding.property}: ${example.detail}`, `    ${finding.host}/${finding.scenario}/${finding.phase}, ${finding.count} schedule(s). First: ${example.fault || "no fault injected"}`, `    faulted operations seen: ${finding.ops.join(" | ")}`, ...example.trace.slice(-12).map((line) => `      ${line}`)];
  return lines.join("\n");
};

const seconds = ((Date.now() - started) / 1000).toFixed(1);
process.stdout.write(`runs: ${runs} fault schedules over ${hosts.join(", ")} (${level2 ? "single faults and fault-then-fault during rollback" : "single faults only"}), ${seconds}s on ${shards} shard(s)\n`);
if (known.length) process.stdout.write(`known findings still present (${known.length}), see SKILL.md:\n${known.map((finding) => `  ${finding.signature}`).join("\n")}\n`);
if (errors.length) process.stdout.write(`harness errors:\n${errors.slice(0, 10).map((line) => `  ${line}`).join("\n")}\n`);
if (fresh.length) process.stdout.write(`NEW violations (${fresh.length}):\n${fresh.map(show).join("\n")}\n`);
if (stale.length) process.stdout.write(`known findings that no longer occur (delete from check/baseline.json after confirming they are fixed):\n${stale.map((entry) => `  ${entry.signature}`).join("\n")}\n`);

if (flag("--write-baseline")) {
  fs.writeFileSync(baselineFile, `${JSON.stringify({ known: [...merged.values()].map((finding) => ({ signature: finding.signature, note: "" })).sort((a, b) => a.signature.localeCompare(b.signature)) }, null, 2)}\n`);
  process.stdout.write(`wrote ${baselineFile}\n`);
}

const bad = fresh.length > 0 || stale.length > 0;
process.stdout.write(bad ? "RESULT: FAIL\n" : errors.length ? "RESULT: HARNESS ERROR\n" : "RESULT: PASS (no violation beyond the known findings)\n");
process.exit(errors.length ? 2 : bad ? 1 : 0);

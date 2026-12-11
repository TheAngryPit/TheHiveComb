#!/usr/bin/env node
import { promises as fsp } from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../../..");
const argValue = (flag) => {
  const at = process.argv.indexOf(flag);
  return at === -1 ? null : process.argv[at + 1];
};
const verbose = process.argv.includes("--verbose");
const root = argValue("--root");
const scenarioName = argValue("--scenario");

const SCENARIOS = {
  "pin-two": [["pin", ["alpha", "gamma"]]],
  "pin-then-unpin": [["pin", ["alpha"]], ["unpin", ["alpha"]]],
  "pin-then-undo": [["pin", ["alpha", "gamma"]], ["undo", []]],
  "adopt-then-unpin": [["adopt", []], ["unpin", ["beta"]]],
};
if (process.argv.includes("--list")) {
  process.stdout.write(`${JSON.stringify(Object.keys(SCENARIOS))}\n`);
  process.exit(0);
}

const refuse = (message) => {
  process.stdout.write(`${JSON.stringify({ refused: message })}\n`);
  process.exit(2);
};
if (!root || !path.isAbsolute(root)) refuse("--root must be an absolute folder");
if (!SCENARIOS[scenarioName]) refuse(`--scenario must be one of ${Object.keys(SCENARIOS).join(", ")}`);
const tmp = process.env.TMPDIR ? await fsp.realpath(process.env.TMPDIR).catch(() => null) : null;
const rootParent = await fsp.realpath(path.dirname(root)).catch(() => null);
if (!tmp || !rootParent || (rootParent !== tmp && !rootParent.startsWith(tmp + path.sep))) refuse(`--root ${root} is not inside this run's TMPDIR`);

const { resolveContext, runPins } = await import(path.join(repoRoot, "dist/src/pins/projection.js"));
const { readLedger } = await import(path.join(repoRoot, "dist/src/pins/ledger.js"));

const mutating = new Set(["rename", "unlink", "link", "symlink", "mkdir", "writeFile", "rm", "rmdir", "chmod", "copyFile"]);
const reading = new Set(["lstat", "stat", "readdir", "readlink", "readFile", "realpath", "access"]);
const original = Object.fromEntries([...mutating, ...reading, "open"].map((name) => [name, fsp[name]]));
const fault = { armed: false, at: 0, count: 0, dead: false, root: "" };
const inside = (target) => typeof target === "string" && target.startsWith(fault.root);
const died = () => Object.assign(new Error("simulated crash: the process died here"), { code: "ECRASH" });
for (const name of Object.keys(original)) {
  fsp[name] = async function faulted(...callArgs) {
    if (fault.dead) throw died();
    const writes = mutating.has(name) || (name === "open" && typeof callArgs[1] === "number" && (callArgs[1] & 0b11) !== 0);
    if (fault.armed && writes && inside(String(callArgs[0]))) {
      fault.count += 1;
      if (fault.count === fault.at) {
        fault.dead = true;
        throw died();
      }
    }
    return original[name].apply(this, callArgs);
  };
}

async function attempt(at, work) {
  Object.assign(fault, { armed: at > 0, at, count: 0, dead: false });
  try {
    await work();
  } catch (error) {
    if (error.code !== "ECRASH" && !fault.dead) throw error;
  }
  const crashed = fault.dead;
  Object.assign(fault, { armed: false, dead: false });
  return { crashed, steps: fault.count };
}

const NATIVE = { "own-skill/SKILL.md": "native, not the app's", "own-file.md": "a native file" };
async function world() {
  const base = await fsp.realpath(await fsp.mkdtemp(path.join(root, "world-")));
  const vault = path.join(base, "vault");
  const skills = path.join(base, "harness-skills");
  const gateway = path.join(base, "gateway");
  for (const name of ["alpha", "beta", "gamma"]) {
    await original.mkdir(path.join(vault, name), { recursive: true });
    await original.writeFile(path.join(vault, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${name}\n---\n${name}\n`);
  }
  await original.mkdir(path.join(skills, "own-skill"), { recursive: true });
  for (const [file, text] of Object.entries(NATIVE)) await original.writeFile(path.join(skills, file), text);
  await original.symlink(path.relative(skills, path.join(vault, "beta")), path.join(skills, "beta"));
  await original.mkdir(gateway, { mode: 0o700 });
  fault.root = base;
  const ctx = await resolveContext(gateway, "claude", skills, vault);
  return { base, ctx };
}

async function snapshot(ctx) {
  const out = {};
  for (const name of (await original.readdir(ctx.skillsDir)).sort()) {
    const file = path.join(ctx.skillsDir, name);
    const stat = await original.lstat(file);
    out[name] = stat.isSymbolicLink() ? `link:${await original.readlink(file)}` : stat.isDirectory() ? "dir" : `file:${await original.readFile(file, "utf8")}`;
  }
  return out;
}
let betaIsNative = true;
const nativeIntact = async (ctx) => {
  for (const [file, text] of Object.entries(NATIVE)) {
    const now = await original.readFile(path.join(ctx.skillsDir, file), "utf8").catch(() => null);
    if (now !== text) return `${file} is ${now === null ? "gone" : "changed"}`;
  }
  const beta = await original.readlink(path.join(ctx.skillsDir, "beta")).catch(() => null);
  if (betaIsNative && beta === null) return "the hand-made beta link is gone, and the app never adopted it";
  return null;
};
const ledgerOf = async (ctx) => (await readLedger(ctx.gatewayDir, ctx.harness)) ?? { links: new Map(), journal: [] };
const clearLock = (ctx) => original.unlink(path.join(ctx.gatewayDir, `pins-${ctx.harness}.lock`)).catch(() => undefined);
const settle = (ctx) => runPins(ctx, "pin", [], true);

async function settledProblems(ctx) {
  const problems = [];
  const folder = await snapshot(ctx);
  const ledger = await ledgerOf(ctx);
  const native = await nativeIntact(ctx);
  if (native) problems.push(`P1 native safe: ${native}`);
  const displaced = Object.keys(folder).filter((name) => /\.claim-/.test(name));
  if (displaced.length) problems.push(`P2 no displaced: still moved aside: ${displaced.join(", ")}`);
  for (const [name, record] of ledger.links) {
    if (folder[name] !== `link:${record.link}`) problems.push(`P3 ledger true: the ledger has ${name} -> ${record.link}, the folder has ${folder[name] ?? "nothing"}`);
  }
  for (const [name, what] of Object.entries(folder)) {
    if (what.startsWith("link:") && name !== "beta" && !ledger.links.has(name)) problems.push(`P3 ledger true: ${name} is an app link the ledger does not know`);
  }
  const open = ledger.journal.filter((entry) => entry.state === "applying");
  if (open.length) problems.push(`P4 settled: ${open.length} journal entr${open.length === 1 ? "y is" : "ies are"} still applying`);
  return problems;
}

async function cleanRun(steps) {
  const { base, ctx } = await world();
  try {
    for (const [action, names] of steps) await runPins(ctx, action, names, true);
    return await snapshot(ctx);
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
}

const steps = SCENARIOS[scenarioName];
const failures = [];
let cases = 0;
let crashPoints = 0;
betaIsNative = !steps.some(([action]) => action === "adopt");
const expected = await cleanRun(steps);
for (let victim = 0; victim < steps.length; victim += 1) {
  let span = 0;
  {
    const { base, ctx } = await world();
    try {
      for (let i = 0; i < victim; i += 1) await runPins(ctx, steps[i][0], steps[i][1], true);
      span = (await attempt(1e9, () => runPins(ctx, steps[victim][0], steps[victim][1], true))).steps;
    } finally {
      await fsp.rm(base, { recursive: true, force: true });
    }
  }
  crashPoints += span;
  for (let at = 1; at <= span; at += 1) {
    for (let again = 0; again <= 12; again += 1) {
      const { base, ctx } = await world();
      const label = `${scenarioName}: ${steps[victim][0]} dies before change ${at}${again ? `, recovery dies before change ${again}` : ""}`;
      try {
        for (let i = 0; i < victim; i += 1) await runPins(ctx, steps[i][0], steps[i][1], true);
        const first = await attempt(at, () => runPins(ctx, steps[victim][0], steps[victim][1], true));
        if (!first.crashed) break;
        const native = await nativeIntact(ctx);
        if (native) failures.push(`${label}: P1 native safe right after the crash: ${native}`);
        await clearLock(ctx);
        const second = await attempt(again, () => settle(ctx));
        if (again && !second.crashed) break;
        await clearLock(ctx);
        await settle(ctx);
        cases += 1;
        for (const problem of await settledProblems(ctx)) failures.push(`${label}: ${problem}`);
        if (steps.slice(victim).every(([action]) => action === "pin" || action === "unpin")) {
          for (let i = victim; i < steps.length; i += 1) await runPins(ctx, steps[i][0], steps[i][1], true);
          const after = await snapshot(ctx);
          if (JSON.stringify(after) !== JSON.stringify(expected)) failures.push(`${label}: P5 retry converges: ${JSON.stringify(after)} instead of ${JSON.stringify(expected)}`);
        }
        if (verbose) process.stderr.write(`ok  ${label}\n`);
      } finally {
        await fsp.rm(base, { recursive: true, force: true });
      }
    }
  }
}

console.log(JSON.stringify({ scenario: scenarioName, commands: steps.map(([action]) => action), crash_points: crashPoints, checked_crash_cases: cases, passed: failures.length === 0, failures }, null, 2));
process.exitCode = failures.length ? 1 : 0;

import cp from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export class Crash extends Error {
  constructor() {
    super("the process died here");
    this.name = "Crash";
  }
}

const promiseMutations = new Set(["writeFile", "appendFile", "mkdir", "mkdtemp", "rm", "rmdir", "unlink", "rename", "link", "symlink", "chmod", "chown", "copyFile", "cp", "truncate", "utimes", "lutimes"]);
const handleMutations = new Set(["writeFile", "write", "appendFile", "truncate", "chmod", "chown", "utimes"]);
const untracked = new Set(["close", "constructor", "fd", "on", "once", "off", "emit", "addListener", "removeListener", "listenerCount", "listeners", "eventNames", "setMaxListeners", "getMaxListeners", "rawListeners", "prependListener", "prependOnceListener", "removeAllListeners", "readableWebStream", "createReadStream", "createWriteStream"]);
const writeBits = fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_TRUNC;

const opensForWrite = (flags) => (typeof flags === "number" ? (flags & writeBits) !== 0 : typeof flags === "string" ? /[wa+]/.test(flags) : false);

const injected = () => Object.assign(new Error("injected failure"), { code: "EIO" });

let active = null;
const handlePaths = new WeakMap();

const shown = (value) => {
  if (typeof value !== "string") return "";
  const root = active?.root;
  const inside = root && value.startsWith(root) ? `<world>${value.slice(root.length)}` : value;
  return inside.replace(/[0-9a-f]{12,}/g, "H").replace(/\d+-H/g, "P-H").replace(/theangry-codex-check-\w+/g, "theangry-codex-check-T").replace(/^\/var\/folders\/[^/]+\/[^/]+\/T\//, "<tmp>/");
};

const step = async (mutating, describe, perform, onOpened) => {
  const run = active;
  if (!run) return perform();
  if (run.dead) throw new Crash();
  const index = run.trace.length;
  run.trace.push({ index, mutating, description: describe() });
  const mode = run.schedule.get(index);
  if (mode === "crash") {
    run.dead = true;
    throw new Crash();
  }
  if (mode === "fail_before") throw injected();
  const result = await perform();
  if (onOpened) onOpened(result);
  if (mutating) run.afterMutation(index);
  if (mode === "fail_after") {
    if (result && typeof result.close === "function") await result.close().catch(() => undefined);
    throw injected();
  }
  return result;
};

const realPromises = { ...fs.promises };
const realSpawnSync = cp.spawnSync;

export async function installFaults() {
  const probe = await realPromises.open(fileURLToPath(import.meta.url));
  const handleProto = Object.getPrototypeOf(probe);
  await probe.close();

  for (const name of Object.keys(realPromises)) {
    if (typeof realPromises[name] !== "function") continue;
    if (name === "open") {
      fs.promises.open = function open(file, flags, mode) {
        return step(opensForWrite(flags ?? "r"), () => `open ${shown(String(file))} ${typeof flags === "number" ? (opensForWrite(flags) ? "write" : "read") : (flags ?? "r")}`,
          () => realPromises.open.call(this, file, flags, mode), (handle) => handlePaths.set(handle, String(file)));
      };
      continue;
    }
    const mutating = promiseMutations.has(name);
    fs.promises[name] = function wrapped(...args) {
      return step(mutating, () => `${name} ${shown(args[0])}${typeof args[1] === "string" && name !== "readFile" && name !== "writeFile" ? ` ${shown(args[1])}` : ""}`, () => realPromises[name].apply(this, args));
    };
  }

  for (const name of Object.getOwnPropertyNames(handleProto)) {
    const original = Object.getOwnPropertyDescriptor(handleProto, name)?.value;
    if (typeof original !== "function" || untracked.has(name)) continue;
    const mutating = handleMutations.has(name);
    handleProto[name] = function wrapped(...args) {
      return step(mutating, () => `handle.${name} ${shown(handlePaths.get(this) ?? "")}`, () => original.apply(this, args));
    };
  }

  cp.spawnSync = function spawnSync(bin, args, options) {
    const argv = Array.isArray(args) ? args : [];
    const run = active;
    const mutating = argv.includes("add") || argv.includes("remove");
    if (!run) return realSpawnSync.call(this, bin, args, options);
    if (run.dead) throw new Crash();
    const index = run.trace.length;
    run.trace.push({ index, mutating, description: `spawn ${path.basename(String(bin))} ${argv.slice(0, 3).map((part) => (/^[0-9a-f]{64}$/.test(part) ? "H" : part)).join(" ")}` });
    const mode = run.schedule.get(index);
    if (mode === "crash") {
      run.dead = true;
      throw new Crash();
    }
    if (mode === "fail_before") return { status: 1, signal: null, stdout: "", stderr: "injected failure", output: null, pid: 0 };
    const result = realSpawnSync.call(this, bin, args, options);
    if (mutating) run.afterMutation(index);
    if (mode === "fail_after") return { status: null, signal: "SIGTERM", stdout: "", stderr: "", output: null, pid: 0, error: Object.assign(new Error("spawnSync ETIMEDOUT"), { code: "ETIMEDOUT" }) };
    return result;
  };
  syncBuiltinESMExports();
}

export function arm({ root, schedule, afterMutation }) {
  active = { root, schedule, afterMutation, dead: false, trace: [] };
  return active;
}

export function disarm() {
  const finished = active;
  active = null;
  return finished;
}

export const isCrash = (error) => error instanceof Crash;

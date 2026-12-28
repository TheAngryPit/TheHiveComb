import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { disableAutostart, type AutostartOptions, type AutostartResult } from "./autostart.js";

export const backgroundPidFile = "init-gateway.pid";

type Background = { state: "stopped" | "not_running" | "not_ours" | "did_not_stop" | "unverifiable"; pid?: number };

const servedFolder = /v2 gateway serve (?:(?:--engine (?:node|blood)|--json|--owner-vault) )*--gateway-dir (.+?)(?= --(?:engine|port|json|owner-vault)(?: |$))/;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

async function exited(pid: number): Promise<boolean> {
  if (!alive(pid)) return true;
  if (process.platform !== "linux") return false;
  const status = await fs.readFile(`/proc/${pid}/status`, "utf8").catch(() => "");
  return /^State:\s+Z\b/m.test(status);
}

const realPath = (folder: string) => fs.realpath(folder).catch(() => path.resolve(folder));

async function procCommandLine(pid: number): Promise<string | null> {
  try {
    const joined = (await fs.readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0").join(" ").trim();
    return joined === "" ? null : joined;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT" ? "" : null;
  }
}

function gatewayCommandLine(pid: number): Promise<string | null> {
  if (process.platform === "linux") return procCommandLine(pid);
  return new Promise((resolve) => {
    execFile("pgrep", ["-fl", "v2 gateway serve "], { encoding: "utf8", timeout: 5000 }, (error, stdout) => {
      if (error !== null) resolve(error.code === 1 ? "" : null);
      else resolve(stdout.split("\n").find((line) => line.startsWith(`${pid} `)) ?? "");
    });
  });
}

async function whoseGateway(pid: number, gatewayDir: string): Promise<"ours" | "other_gateway" | "not_a_gateway" | null> {
  const command = await gatewayCommandLine(pid);
  if (command === null) return null;
  const served = servedFolder.exec(command)?.[1];
  if (served === undefined) return "not_a_gateway";
  return await realPath(served) === await realPath(gatewayDir) ? "ours" : "other_gateway";
}

async function stopBackground(gatewayDir: string): Promise<Background> {
  const file = path.join(gatewayDir, backgroundPidFile);
  const text = await fs.readFile(file, "utf8").catch(() => null);
  if (text === null) return { state: "not_running" };
  const forget = () => fs.rm(file, { force: true });
  const pid = Number(text.trim());
  if (!Number.isInteger(pid) || pid < 2 || !alive(pid)) {
    await forget();
    return { state: "not_running" };
  }
  const whose = await whoseGateway(pid, gatewayDir);
  if (whose === null) return { state: "unverifiable", pid };
  if (whose === "not_a_gateway") {
    await forget();
    return { state: "not_ours", pid };
  }
  if (whose === "other_gateway") return { state: "not_ours", pid };
  try { process.kill(pid, "SIGTERM"); } catch { }
  if (!await waitForExit(() => exited(pid))) return { state: "did_not_stop", pid };
  await forget();
  return { state: "stopped", pid };
}

export async function stopGateway(options: Pick<AutostartOptions, "gatewayDir" | "label" | "launchAgentsDir">): Promise<AutostartResult> {
  const autostart: AutostartResult = process.platform === "darwin" ? await disableAutostart(options) : { status: "ok", reason: "no_login_agent_on_this_system" };
  const background = await stopBackground(options.gatewayDir);
  const both = { background, autostart };
  if (autostart.status !== "ok") return { status: autostart.status, reason: autostart.reason, ...both };
  if (background.state === "did_not_stop") return { status: "unavailable", reason: "gateway_did_not_stop", ...both };
  if (background.state === "unverifiable") return { status: "unavailable", reason: "process_identity_unreadable", ...both };
  return { status: "ok", reason: background.state === "stopped" || autostart.reason === "autostart_disabled" ? "gateway_stopped" : "nothing_to_stop", ...both };
}

export async function waitForExit(check: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i <= 100; i += 1) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 100));
    if (await check()) return true;
  }
  return false;
}

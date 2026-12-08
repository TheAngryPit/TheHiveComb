import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { disableAutostart, type AutostartOptions, type AutostartResult } from "./autostart.js";

export const backgroundPidFile = "init-gateway.pid";

type Background = { state: "stopped" | "not_running" | "not_ours" | "did_not_stop" | "unverifiable"; pid?: number };

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

function runsOurGateway(pid: number, gatewayDir: string): Promise<boolean | null> {
  return new Promise((resolve) => {
    execFile("pgrep", ["-f", `v2 gateway serve --gateway-dir ${escapeRegex(gatewayDir)} --port `], { encoding: "utf8", timeout: 5000 }, (error, stdout) => {
      if (error === null) resolve(stdout.split("\n").map(Number).includes(pid));
      else resolve(error.code === 1 ? false : null);
    });
  });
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
  const ours = await runsOurGateway(pid, gatewayDir);
  if (ours === null) return { state: "unverifiable", pid };
  if (!ours) {
    await forget();
    return { state: "not_ours", pid };
  }
  try { process.kill(pid, "SIGTERM"); } catch { }
  for (let i = 0; i < 100 && alive(pid); i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  if (alive(pid)) return { state: "did_not_stop", pid };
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

import os from "node:os";
import { adapters, type ArmOptions } from "./arms.js";
import { authFor, findBins, hostEnv, hostLabels, hostVersion, type Auth, type HostBins } from "./hosts.js";
import type { BenchOptions } from "./options.js";
import { loadSuite, shippedSuiteDir } from "./suite.js";
import { hostIds, type ArmId, type HostId, type Suite } from "./types.js";

export type DoctorArm = { id: ArmId; summary: string; ok: boolean; reason?: string; install?: string };
export type DoctorHost = { id: HostId; label: string; bin: string | null; version: string | null; auth: Auth; arms: DoctorArm[] };

export const armOptionsFrom = (options: BenchOptions, env: NodeJS.ProcessEnv, cliPath: string): ArmOptions => ({
  cliPath, env, extraEnvNames: (env.THEHIVECOMB_BENCH_ENV ?? "").split(",").map((name) => name.trim()).filter(Boolean),
  codexAuthFile: options.codexAuthFile, executorApp: options.executorApp, executorHome: options.executorHome,
  typesafeKeyFile: options.typesafeKeyFile, typesafeBaseUrl: options.typesafeBaseUrl,
});

export async function inspectHost(host: HostId, bins: HostBins, options: BenchOptions, armOptions: ArmOptions, loaded?: Suite | null): Promise<DoctorHost> {
  const bin = bins[host];
  const probeEnv = hostEnv(host, os.tmpdir(), os.tmpdir(), armOptions.extraEnvNames, armOptions.env);
  const suite = loaded === undefined ? await loadSuite(options.suite ?? shippedSuiteDir()).catch((): null => null) : loaded;
  const arms = adapters.map((adapter): DoctorArm => {
    if (!bin) return { id: adapter.id, summary: adapter.summary, ok: false, reason: `${hostLabels[host]} is not installed on this machine` };
    const found = adapter.availability(host, bins, armOptions, suite);
    return found.ok ? { id: adapter.id, summary: adapter.summary, ok: true } : { id: adapter.id, summary: adapter.summary, ok: false, reason: found.reason, ...(found.install ? { install: found.install } : {}) };
  });
  return { id: host, label: hostLabels[host], bin, version: bin ? hostVersion(bin, probeEnv) : null, auth: authFor(host, armOptions.env, options.codexAuthFile), arms };
}

export async function doctor(options: BenchOptions, env: NodeJS.ProcessEnv, cliPath: string): Promise<DoctorHost[]> {
  const bins = await findBins(options.bins);
  const armOptions = armOptionsFrom(options, env, cliPath);
  const hosts = options.host ? [options.host] : [...hostIds];
  return Promise.all(hosts.map((host) => inspectHost(host, bins, options, armOptions)));
}

export function doctorText(hosts: DoctorHost[]): string {
  const lines = ["TheHiveComb bench doctor", ""];
  for (const host of hosts) {
    lines.push(`${host.label}`);
    lines.push(`  Binary       ${host.bin ?? "not found"}${host.version ? `  (${host.version})` : ""}`);
    lines.push(`  Sign-in      ${host.auth.ok ? `ready via ${host.auth.how}` : `not ready: ${host.auth.next ?? host.auth.how}`}`);
    for (const arm of host.arms) {
      lines.push(`  ${arm.id.padEnd(13)}${arm.ok ? "can run" : `not_run: ${arm.reason}`}`);
      if (arm.install) lines.push(`               to enable it: ${arm.install}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

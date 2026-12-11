import { exercise } from "./explore.mjs";
import { installFaults } from "./faults.mjs";
import { loadHost } from "./hosts.mjs";

const [hostName, scenario, phase, ...faults] = process.argv.slice(2);
if (!hostName || !scenario || !phase) {
  process.stderr.write("usage: node replay.mjs <claude|codex> <scenario> <install|uninstall> [<op index>:<crash|fail_before|fail_after> ...]\n");
  process.exit(2);
}
const schedule = new Map(faults.map((fault) => {
  const [index, mode] = fault.split(":");
  return [Number(index), mode];
}));
await installFaults();
const host = await loadHost(hostName);
const outcome = await exercise(host, scenario, phase, schedule, null);
process.stdout.write(`${outcome.trace.map((entry) => `${entry.index}${entry.mutating ? "*" : " "} ${schedule.has(entry.index) ? `[${schedule.get(entry.index)}] ` : ""}${entry.description}`).join("\n")}\n`);
process.stdout.write(`${outcome.violations.length ? JSON.stringify(outcome.violations.map(({ property, detail, fault }) => ({ property, detail, fault })), null, 2) : "no violation"}\n`);
process.exit(0);

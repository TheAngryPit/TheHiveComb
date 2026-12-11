import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { childEnv, recorder, repoRoot } from "../lib/core.mjs";

const harness = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../lib/pins-crash.mjs");
const properties = ["P1 native safe", "P2 no displaced", "P3 ledger true", "P4 settled", "P5 retry converges"];

function crash(state, args) {
  const run = spawnSync(process.execPath, [harness, ...args], { cwd: repoRoot, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 300_000, env: childEnv(state.run_dir) });
  let body;
  try {
    body = JSON.parse(run.stdout);
  } catch {
    body = undefined;
  }
  return { command: ["node", "scripts/lib/pins-crash.mjs", ...args], exit: run.status, stderr: run.stderr, body };
}

export default async function run(state) {
  const rec = recorder(state, "pins-crash-safety");
  const scratch = path.join(state.run_dir, "tmp", "pins-crash");
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.mkdirSync(scratch, { recursive: true });
  try {
    const listed = crash(state, ["--list"]);
    const scenarios = Array.isArray(listed.body) ? listed.body : [];

    await rec.step("harness-refuses-a-root-outside-the-run-tmp", "scripts/lib/pins-crash.mjs --root <run>/home", async () => {
      const outside = path.join(state.run_dir, "home");
      const before = fs.readdirSync(outside);
      const r = crash(state, ["--root", outside, "--scenario", scenarios[0] ?? "pin-two"]);
      return {
        input: r.command.join(" "),
        output: { listed, refused: r, before, after: fs.readdirSync(outside) },
        checks: [
          ["the harness lists its scenarios", scenarios.length > 0],
          ["exit 2", r.exit === 2],
          ["it says the root is not inside this run's TMPDIR", r.body?.refused?.includes("is not inside this run's TMPDIR") === true],
          ["nothing was created in that folder", fs.readdirSync(outside).join() === before.join()],
        ],
      };
    });

    for (const scenario of scenarios) {
      await rec.step(`crash-${scenario}`, "dist/src/pins/projection.js runPins under node:fs fault injection", async () => {
        const r = crash(state, ["--root", scratch, "--scenario", scenario]);
        const failures = r.body?.failures ?? [];
        return {
          input: r.command.join(" "),
          output: r,
          checks: [
            ["exit 0", r.exit === 0],
            ["the commands make filesystem changes to kill", (r.body?.crash_points ?? 0) > 0],
            ["every crash point was reached and settled", (r.body?.checked_crash_cases ?? 0) >= (r.body?.crash_points ?? 1)],
            ...properties.map((property) => [`${property} holds at every crash`, r.body !== undefined && !failures.some((line) => line.includes(property))]),
            ["no failure line at all", failures.length === 0],
          ],
        };
      });
    }

    await rec.step("scratch-folders-removed", "<run>/tmp/pins-crash", async () => {
      const left = fs.readdirSync(scratch);
      return { input: "list the scratch root after every scenario", output: left, checks: [["no world is left behind", left.length === 0]] };
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return rec.finish();
}

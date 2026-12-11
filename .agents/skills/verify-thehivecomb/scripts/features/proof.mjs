import fs from "node:fs";
import path from "node:path";
import { product, recorder } from "../lib/core.mjs";
import { inventoryFixtureFlags } from "../lib/fixtures.mjs";

export default async function run(state) {
  const rec = recorder(state, "proof");
  await rec.step("requires-json", "bin/thehivecomb proof", async () => {
    const r = product(state, ["proof"]);
    return { input: r.command.join(" "), output: r, checks: [["exit 2", r.exit === 2], ["stderr says proof currently requires --json", r.stderr.includes("proof currently requires --json")]] };
  });
  let stdoutPack = null;
  await rec.step("stdout-pack", "bin/thehivecomb proof --json <fixture roots>", async () => {
    const r = product(state, ["proof", ...inventoryFixtureFlags]);
    stdoutPack = r.body;
    return {
      input: r.command.join(" "),
      output: { exit: r.exit, stderr: r.stderr, pack: r.body },
      checks: [
        ["exit 0 and the versioned schema", r.exit === 0 && r.body?.schema_version === "theangryskills.proof.v1"],
        ["read-only and bounded to the roots", r.body?.run_policy?.read_only === true && r.body?.run_policy?.bounded_roots_only === true],
        ["a mutation success is not claimed without an observed delta", r.body?.run_policy?.mutation_success_claim === "not_claimed_without_observed_delta"],
        ["the fixture counts are 6 roots and 6 agent runtimes", r.body?.inventory_counts?.roots === 6 && r.body?.inventory_counts?.agent_runtimes === 6],
        ["no forbidden action occurred", r.body?.forbidden_actions_occurred === "no"],
      ],
    };
  });
  await rec.step("output-file", "bin/thehivecomb proof --json --output <path>", async () => {
    const target = path.join(state.run_dir, "tmp", "proof", "nested", "proof-pack.json");
    const r = product(state, ["proof", ...inventoryFixtureFlags, "--output", target]);
    const present = fs.existsSync(target);
    const written = present ? JSON.parse(fs.readFileSync(target, "utf8")) : null;
    return {
      input: r.command.join(" "),
      output: { exit: r.exit, stderr: r.stderr, stdout_pack: r.body, written_file: written, parents_created: present },
      checks: [
        ["exit 0", r.exit === 0],
        ["the file exists after the process exits, its parent directories created", present],
        ["the written JSON matches stdout and the earlier stdout pack", JSON.stringify(written) === JSON.stringify(r.body) && JSON.stringify(written) === JSON.stringify(stdoutPack)],
      ],
    };
  });
  await rec.step("output-not-on-inventory", "bin/thehivecomb inventory --output", async () => {
    const r = product(state, ["inventory", ...inventoryFixtureFlags, "--output", path.join(state.run_dir, "tmp", "never.json")]);
    return { input: r.command.join(" "), output: r, checks: [["--output is a proof-only flag: inventory rejects it with exit 2", r.exit === 2], ["and writes nothing", !fs.existsSync(path.join(state.run_dir, "tmp", "never.json"))]] };
  });
  return rec.finish();
}

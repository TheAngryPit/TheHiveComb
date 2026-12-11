import { product, recorder } from "../lib/core.mjs";
import { inventoryFixtureFlags } from "../lib/fixtures.mjs";

const fixtureSlugs = ["codex-alpha", "collision-tool", "drift-tool", "risky-skill", "local-untracked"];

export default async function run(state) {
  const rec = recorder(state, "inventory");
  await rec.step("requires-json", "bin/thehivecomb inventory", async () => {
    const r = product(state, ["inventory"]);
    return { input: r.command.join(" "), output: r, checks: [["exit 2", r.exit === 2], ["stderr says inventory currently requires --json, with the usage", r.stderr.includes("inventory currently requires --json") && r.stderr.includes("Usage: thehivecomb")], ["stdout is empty", r.stdout === ""]] };
  });
  await rec.step("empty-bounded-scan", "bin/thehivecomb inventory --json --no-default-roots", async () => {
    const r = product(state, ["inventory", "--json", "--no-default-roots"]);
    return {
      input: r.command.join(" "),
      output: r,
      checks: [["exit 0", r.exit === 0], ["versioned snapshot", r.body?.schema_version === "theangryskills.inventory.v1"], ["no roots and no installations", r.body?.roots?.length === 0 && r.body?.installations?.length === 0]],
    };
  });
  await rec.step("fixture-inventory", "bin/thehivecomb inventory --json <fixture roots>", async () => {
    const r = product(state, ["inventory", ...inventoryFixtureFlags]);
    const slugs = (r.body?.installations ?? []).map((row) => row.slug);
    const codexAlpha = (r.body?.installations ?? []).find((row) => row.slug === "codex-alpha");
    return {
      input: r.command.join(" "),
      output: { exit: r.exit, stderr: r.stderr, inventory: r.body },
      checks: [
        ["exit 0 and the versioned schema", r.exit === 0 && r.body?.schema_version === "theangryskills.inventory.v1"],
        ["at least 6 installations", slugs.length >= 6],
        ["the fixture identities are present", fixtureSlugs.every((slug) => slugs.includes(slug))],
        ["the scan is bounded to the configured roots", r.body?.scan_policy?.bounded === true && r.body?.scan_policy?.configured_roots_only === true],
        ["no forbidden action occurred", (r.body?.forbidden_actions ?? []).length > 0 && r.body.forbidden_actions.every((row) => row.occurred === false)],
        ["codex-alpha carries the alias and source its own SKILL.md frontmatter names", codexAlpha?.aliases?.some((row) => row.value === "Operator Alpha" && row.source === "frontmatter") === true && codexAlpha?.source_refs?.installed?.value === "theangryskills/codex-alpha"],
      ],
    };
  });
  await rec.step("deterministic", "bin/thehivecomb inventory --json <fixture roots> (twice)", async () => {
    const strip = (body) => JSON.stringify(body, (key, value) => (/(^|_)(at|time|timestamp|generated)$/.test(key) ? undefined : value));
    const first = product(state, ["inventory", ...inventoryFixtureFlags]);
    const second = product(state, ["inventory", ...inventoryFixtureFlags]);
    return {
      input: "two identical fixture scans",
      output: { first_exit: first.exit, second_exit: second.exit, equal: strip(first.body) === strip(second.body) },
      checks: [["both exit 0", first.exit === 0 && second.exit === 0], ["the two snapshots are equal", strip(first.body) === strip(second.body)]],
    };
  });
  return rec.finish();
}

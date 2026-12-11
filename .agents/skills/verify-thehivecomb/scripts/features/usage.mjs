import { product, recorder } from "../lib/core.mjs";

const banner = "Usage: thehivecomb init";

export default async function run(state) {
  const rec = recorder(state, "usage");
  const cases = [
    ["missing-command", [], ["Unknown command: (missing)", banner]],
    ["unknown-command", ["bogus"], ["Unknown command: bogus", banner]],
    ["missing-json", ["inventory"], ["inventory currently requires --json"]],
    ["unknown-init-option", ["init", "--bogus"], ["Unknown init option: --bogus"]],
    ["bad-init-hosts", ["init", "--hosts", "bogus"], ["--hosts takes claude, codex"]],
  ];
  for (const [label, args, needles] of cases) {
    await rec.step(label, `bin/thehivecomb ${args.join(" ")}`.trim(), async () => {
      const r = product(state, args);
      return { input: r.command.join(" "), output: r, checks: [["exit 2", r.exit === 2], ["stderr carries the message and the usage text", needles.every((needle) => r.stderr.includes(needle))], ["stdout is empty", r.stdout === ""]] };
    });
  }
  await rec.step("help-is-not-an-error", "bin/thehivecomb --help", async () => {
    const r = product(state, ["--help"]);
    return { input: r.command.join(" "), output: r, checks: [["exit 0", r.exit === 0], ["the usage text is on stdout", r.stdout.includes(banner)], ["stderr is empty", r.stderr === ""]] };
  });
  await rec.step("banner-lists-the-commands", "bin/thehivecomb", async () => {
    const r = product(state, []);
    const lines = ["thehivecomb init", "thehivecomb v2 gateway", "thehivecomb inventory --json", "thehivecomb handoff --json", "thehivecomb proof --json"];
    return { input: r.command.join(" "), output: r, checks: [["the banner has the init, v2 gateway, inventory, handoff and proof lines", lines.every((line) => r.stderr.includes(line))]] };
  });
  await rec.step("v2-family", "bin/thehivecomb v2", async () => {
    const bare = product(state, ["v2"]);
    const help = product(state, ["v2", "gateway", "--help"]);
    const bareOperation = product(state, ["v2", "gateway"]);
    return {
      input: "v2, then v2 gateway --help, then v2 gateway with no operation",
      output: { bare, help, bareOperation },
      checks: [
        ["v2 alone is exit 1 with Unknown v2 command, not the top-level banner", bare.exit === 1 && bare.stderr.includes("Unknown v2 command: (missing)") && !bare.stderr.includes(banner)],
        ["v2 gateway --help answers exit 0 with usage text", help.exit === 0 && (help.stdout + help.stderr).length > 0],
        ["v2 gateway with no operation is exit 2", bareOperation.exit === 2],
      ],
    };
  });
  return rec.finish();
}

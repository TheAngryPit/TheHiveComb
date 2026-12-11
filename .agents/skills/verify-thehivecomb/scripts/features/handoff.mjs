import fs from "node:fs";
import path from "node:path";
import { product, recorder, repoRoot } from "../lib/core.mjs";
import { codexFixtureRoot, fakeNpx, nativeSecurityEvidence } from "../lib/fixtures.mjs";

export default async function run(state) {
  const rec = recorder(state, "handoff");
  const work = path.join(state.run_dir, "tmp", "handoff");
  const copyFixture = (name) => {
    const target = path.join(work, name);
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(path.join(repoRoot, codexFixtureRoot), target, { recursive: true });
    return target;
  };
  await rec.step("requires-json", "bin/thehivecomb handoff", async () => {
    const r = product(state, ["handoff"]);
    return { input: r.command.join(" "), output: r, checks: [["exit 2", r.exit === 2], ["stderr says handoff currently requires --json", r.stderr.includes("handoff currently requires --json")]] };
  });
  for (const flag of ["-y", "--all"]) {
    await rec.step(`forbidden-${flag.replaceAll("-", "")}`, `bin/thehivecomb handoff --npx-arg ${flag}`, async () => {
      const codex = copyFixture(`forbidden-${flag.replaceAll("-", "")}`);
      const r = product(state, ["handoff", "--json", "--codex-root", codex, "--npx-command", process.execPath, "--npx-arg", flag], { env: { THEANGRYSKILLS_FAKE_TARGET_ROOT: codex } });
      return {
        input: r.command.join(" "),
        output: r,
        checks: [
          ["exit 2 before anything is launched", r.exit === 2],
          [`stderr names the forbidden prompt automation flag ${flag}`, r.stderr.includes(`Forbidden prompt automation flag: ${flag}`)],
          ["the stand-in command never ran: no observed-new directory", !fs.existsSync(path.join(codex, "observed-new"))],
        ],
      };
    });
  }
  await rec.step("fake-npx-observed-delta", "bin/thehivecomb handoff --json (fake npx on a copy of the codex fixture)", async () => {
    const codex = copyFixture("fake-npx");
    const r = product(state, ["handoff", "--json", "--codex-root", codex, "--native-security-evidence", nativeSecurityEvidence, "--npx-command", process.execPath, "--npx-arg", fakeNpx], { env: { THEANGRYSKILLS_FAKE_TARGET_ROOT: codex } });
    const delta = r.body?.observed_delta;
    const alpha = (delta?.modified_installations ?? []).find((row) => row.slug === "codex-alpha");
    return {
      input: r.command.join(" "),
      output: r,
      checks: [
        ["exit 0 and the versioned schema", r.exit === 0 && r.body?.schema_version === "theangryskills.handoff.v1"],
        ["the rescan saw observed-new as new", (delta?.new_installations ?? []).some((row) => row.slug === "observed-new")],
        ["it saw codex-alpha modified, with different content hashes", Boolean(alpha?.before_content_hash && alpha?.after_content_hash && alpha.before_content_hash !== alpha.after_content_hash)],
        ["it saw duplicate-tool removed", (delta?.removed_installations ?? []).some((row) => row.slug === "duplicate-tool")],
        ["the command's own output is context, not install proof", r.body?.command_context?.proof_role === "context_only_not_install_proof"],
        ["the files on disk agree with the delta", fs.existsSync(path.join(codex, "observed-new", "SKILL.md")) && !fs.existsSync(path.join(codex, "duplicate-tool"))],
      ],
    };
  });
  return rec.finish();
}

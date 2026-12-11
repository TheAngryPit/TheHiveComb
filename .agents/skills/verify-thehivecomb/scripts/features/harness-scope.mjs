import { cli, fixtureSkills, recorder, sleep, tool } from "../lib/core.mjs";

export default async function run(state) {
  const rec = recorder(state, "harness-scope");
  const scope = (...args) => cli(state, ["scope", "--gateway-dir", state.gateway_dir, "--harness-id", state.harness_id, ...args]);
  const total = Object.keys(fixtureSkills).length;
  await rec.step("show-all", "CLI v2 gateway scope --action show", async () => {
    const r = scope("--action", "show");
    return { input: r.command, output: r, checks: [["a new harness reaches the whole vault", r.json?.scope === "all" && r.json?.reaches === total]] };
  });
  await rec.step("suggest-from-usage", "CLI v2 gateway scope --action suggest", async () => {
    await tool(state, "load", { name: "verify-auth-audit" });
    let r;
    for (let i = 0; i < 20; i += 1) {
      r = scope("--action", "suggest");
      if ((r.json?.used ?? []).some((row) => row.name === "verify-auth-audit")) break;
      await sleep(250);
    }
    return { input: r.command, output: r, checks: [["suggest lists what this harness loaded through the gateway", (r.json?.used ?? []).some((row) => row.name === "verify-auth-audit")]] };
  });
  await rec.step("set-preview", "CLI v2 gateway scope --action set", async () => {
    const r = scope("--action", "set", "--skill", "verify-auth-audit");
    const shown = scope("--action", "show");
    return { input: r.command, output: { preview: r, then_show: shown }, checks: [["without --apply it only previews", r.json?.status === "preview"], ["the scope is still all", shown.json?.scope === "all"]] };
  });
  await rec.step("set-apply", "CLI v2 gateway scope --action set --apply", async () => {
    const r = scope("--action", "set", "--skill", "verify-auth-audit", "--apply");
    const shown = scope("--action", "show");
    return {
      input: r.command,
      output: { applied: r, then_show: shown },
      checks: [["applied", r.json?.status === "ok"], ["the harness now reaches 1 of the fixture skills", shown.json?.scope === "selected" && shown.json?.reaches === 1 && shown.json?.of === total]],
    };
  });
  await rec.step("search-narrowed", "MCP tool search", async () => {
    const out = await tool(state, "search", { query: "landing page typography" });
    const inside = await tool(state, "search", { query: "authentication session audit" });
    return {
      input: "search outside scope, then inside scope",
      output: { outside: out, inside },
      checks: [
        ["the out-of-scope skill is not found", !JSON.stringify(out.result?.candidates ?? []).includes("verify-landing-typography")],
        ["the in-scope skill is found", inside.result?.candidates?.[0]?.name === "verify-auth-audit"],
        ["the answer names the narrowed scope", out.result?.scope === "selected" && out.result?.total_skills === 1],
      ],
    };
  });
  await rec.step("load-outside-scope", "MCP tool load", async () => {
    const hidden = await tool(state, "load", { name: "verify-landing-typography" });
    const unknown = await tool(state, "load", { name: "no-such-skill-xyz" });
    return {
      input: "load an out-of-scope skill, then a skill that does not exist",
      output: { hidden, unknown },
      checks: [["not_found: scope hides it from load too", hidden.result?.status === "not_found" && hidden.isError === true], ["out of scope answers with the same reason as a skill that does not exist", hidden.result?.reason === unknown.result?.reason]],
    };
  });
  await rec.step("clear", "CLI v2 gateway scope --action clear --apply", async () => {
    const r = scope("--action", "clear", "--apply");
    const back = await tool(state, "search", { query: "landing page typography" });
    return {
      input: r.command,
      output: { cleared: r, search: back },
      checks: [["cleared", r.json?.status === "ok"], ["the skill is findable again", back.result?.candidates?.[0]?.name === "verify-landing-typography"], ["the answer is back to the whole vault", back.result?.scope === "all"]],
    };
  });
  return rec.finish();
}

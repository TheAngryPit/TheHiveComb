import { cli, recorder, rpc, sleep } from "../lib/core.mjs";

export default async function run(state) {
  const rec = recorder(state, "hint-usage");
  await rec.step("hint-not-configured", "CLI v2 gateway hint --action show", async () => {
    const r = cli(state, ["hint", "--gateway-dir", state.gateway_dir, "--action", "show"]);
    return { input: r.command, output: r, checks: [["no hint key is set on a fresh gateway", r.json?.reason === "hint_not_configured" && r.json?.hint === null]] };
  });
  await rec.step("hint-unavailable", "MCP theangryskills/hint", async () => {
    const r = await rpc(state, "theangryskills/hint", { message: "polish my landing page" });
    return { input: "theangryskills/hint with no key configured", output: r, checks: [["answers unavailable hint_not_configured, no model is called", r.result?.status === "unavailable" && r.result?.reason === "hint_not_configured"]] };
  });
  let statsBaseline = { decisions: 0, skipped: 0 };
  await rec.step("stats-baseline", "CLI v2 gateway hint --action stats", async () => {
    const r = cli(state, ["hint", "--gateway-dir", state.gateway_dir, "--action", "stats"]);
    statsBaseline = { decisions: r.json?.decisions ?? 0, skipped: r.json?.skipped ?? 0 };
    return { input: r.command, output: r, checks: [["stats answers ok with numeric counts (zero on a fresh gateway)", r.json?.status === "ok" && Number.isInteger(r.json?.decisions) && Number.isInteger(r.json?.skipped)]] };
  });
  await rec.step("record-skipped", "MCP theangryskills/hint_record", async () => {
    const r = await rpc(state, "theangryskills/hint_record", { action: "skipped", rubric_version: "verify-1", why: "verify-thehivecomb" });
    return { input: "hint_record action=skipped", output: r, checks: [["ok", r.result?.status === "ok"]] };
  });
  await rec.step("record-decisions", "MCP theangryskills/hint_record", async () => {
    const a = await rpc(state, "theangryskills/hint_record", { action: "hint", skill: "verify-landing-typography", rubric_version: "verify-1", why: "verify-thehivecomb" });
    const b = await rpc(state, "theangryskills/hint_record", { action: "search", rubric_version: "verify-1", why: "verify-thehivecomb" });
    const c = await rpc(state, "theangryskills/hint_record", { action: "quiet", rubric_version: "verify-1", why: "verify-thehivecomb" });
    return { input: "hint_record action=hint, search, quiet", output: [a, b, c], checks: [["all three ok", [a, b, c].every((r) => r.result?.status === "ok")]] };
  });
  await rec.step("record-invalid", "MCP theangryskills/hint_record", async () => {
    const r = await rpc(state, "theangryskills/hint_record", { action: "bogus" });
    return { input: "hint_record action=bogus", output: r, checks: [["rejected as invalid_request action_required", r.result?.status === "invalid_request" && r.result?.reason === "action_required"]] };
  });
  await rec.step("stats-after", "CLI v2 gateway hint --action stats", async () => {
    let r;
    for (let i = 0; i < 20; i += 1) {
      r = cli(state, ["hint", "--gateway-dir", state.gateway_dir, "--action", "stats"]);
      if (r.json?.skipped === statsBaseline.skipped + 1 && r.json?.decisions === statsBaseline.decisions + 3) break;
      await sleep(250);
    }
    return {
      input: r.command,
      output: r,
      checks: [
        ["skipped rose by 1 (the outage shows in the store)", r.json?.skipped === statsBaseline.skipped + 1],
        ["decisions rose by 3 (hint, search, quiet)", r.json?.decisions === statsBaseline.decisions + 3],
        ["the rejected record left no row (skipped + decisions rose by exactly 4)", r.json?.skipped + r.json?.decisions === statsBaseline.skipped + statsBaseline.decisions + 4],
      ],
    };
  });
  const gateway = (op, ...args) => cli(state, [op, "--gateway-dir", state.gateway_dir, "--harness-id", state.harness_id, ...args]);
  await rec.step("finished-without-load", "MCP run_finished and CLI replay", async () => {
    const run = "verify-" + Date.now();
    const before = gateway("replay", "--run-id", run);
    const receipt = await rpc(state, "theangryskills/run_finished", { run, session_id: "verify" });
    let after;
    for (let attempt = 0; attempt < 20; attempt++) {
      after = gateway("replay", "--run-id", run);
      if (after.json?.finished) break;
      await sleep(100);
    }
    return {
      input: { run, harness: state.harness_id },
      output: { before, receipt, after },
      checks: [
        ["unknown before finish", before.json?.reason === "run_not_found"],
        ["finish acknowledged", receipt.result?.status === "ok"],
        ["same harness and run", after.json?.finished?.harness === state.harness_id && after.json?.finished?.run_id === run],
        ["no invented activation", after.json?.activations?.length === 0],
      ],
    };
  });
  await rec.step("shadow", "CLI shadow", async () => {
    const result = gateway("shadow");
    return {
      input: result.command,
      output: result,
      checks: [
        ["same harness", result.json?.harness_id === state.harness_id],
        ["rank comparison", result.json?.reason === "shadow_ranked" && Array.isArray(result.json.current?.rows) && Boolean(result.json.comparison)],
      ],
    };
  });
  return rec.finish();
}

import fs from "node:fs";
import { arm, disarm, installFaults, isCrash } from "./faults.mjs";
import { loadHost } from "./hosts.mjs";

const journalProblems = (snapshot, phase) => {
  const problems = [];
  const { receipt, artifacts, bearing } = snapshot;
  if (phase === "uninstall") return receipt === null && snapshot.registry.length > 0 ? ["a live token is registered and no receipt names it"] : [];
  if (artifacts.length > 0 && receipt === null) problems.push(`${artifacts.join(", ")} exist and no receipt names them`);
  if (artifacts.length > 0 && receipt === "invalid") problems.push("the receipt is unreadable while artifacts exist");
  for (const item of bearing) if (!receipt || receipt === "invalid" || receipt.tokenSha !== item.sha) problems.push(`a token in ${item.where} that no receipt names`);
  return problems;
};

const dirty = (snapshot) => [
  ...snapshot.artifacts.map((artifact) => `still there: ${artifact}`),
  ...(snapshot.receipt ? ["receipt still there"] : []),
  ...(snapshot.configProblem ? [snapshot.configProblem] : []),
];

const succeeded = (result) => result && (result.status === "ok" || result.status === "degraded");
const describeFault = (schedule, trace) => [...schedule.entries()].sort(([a], [b]) => a - b).map(([index, mode]) => `${mode} at op ${index} (${trace[index]?.description ?? "?"})`).join(" then ");

const modesOf = (schedule) => [...schedule.entries()].sort(([a], [b]) => a - b).map(([, mode]) => mode).join(" then ");

const opKinds = (schedule, trace) => [...schedule.keys()].sort((a, b) => a - b).map((index) => {
  const description = trace[index]?.description ?? "?";
  return description.startsWith("spawn ") ? description.split(" ").slice(0, 4).join(" ") : description.split(" ")[0];
}).join(" then ");

const causeOf = (detail) => [...new Set(detail.split("; ").map((part) => part
  .replace(/plugin:\S+/g, "plugin file")
  .replace(/skill:\S+/g, "skill file")
  .replace(/registry:\w+/g, "registry entry")
  .replace(/kept ([a-z_]+):[^\s,)]+/g, "kept $1")
  .replace(/\([0-9a-f]{8}\)/g, "(H)")
  .replace(/[0-9a-f]{8,}/g, "H")))].sort().join("; ");

const steps = (trace, upTo) => trace.slice(0, upTo + 1).filter((entry) => entry.mutating).map((entry) => `${entry.index}: ${entry.description}`);

async function exercise(host, scenario, phase, schedule, expected) {
  const world = host.make(scenario);
  const violations = [];
  let diverged = null;
  try {
    if (phase === "uninstall") {
      const prepared = await host.install(world, true);
      if (!succeeded(prepared)) throw new Error(`setup install failed: ${JSON.stringify(prepared)}`);
    }
    let firstJournal = null;
    let harnessFailure = null;
    const run = arm({
      root: world.root,
      schedule,
      afterMutation: (index) => {
        if (firstJournal) return;
        try {
          const problems = journalProblems(host.snapshot(world), phase);
          if (problems.length > 0) firstJournal = { detail: problems.join("; "), index, description: run.trace[index].description };
        } catch (error) {
          harnessFailure = error;
        }
      },
    });
    let result = null;
    let thrown = null;
    try {
      result = phase === "install" ? await host.install(world, true) : await host.uninstall(world);
    } catch (error) {
      thrown = error;
    }
    const finished = disarm();
    if (harnessFailure) throw harnessFailure;
    const trace = finished.trace;
    for (const [index] of schedule) {
      if (expected && trace[index] && expected[index] && trace[index].description !== expected[index].description) diverged = `op ${index} was ${trace[index].description}, expected ${expected[index].description}`;
    }
    const where = describeFault(schedule, trace);
    const record = (property, detail, extra = {}) => violations.push({ property, detail, fault: where, modes: modesOf(schedule), opKinds: opKinds(schedule, trace), trace: steps(trace, extra.upTo ?? trace.length - 1), ...extra });

    if (firstJournal) record("journal-covers-artifacts", firstJournal.detail, { upTo: firstJournal.index, signatureOp: firstJournal.description });

    const after = host.snapshot(world);
    const crashed = finished.dead;
    if (!crashed) {
      const problems = dirty(after);
      if (phase === "install") {
        if (thrown) {
          if (problems.length > 0) record("failure-leaves-no-residue", `install threw (${thrown.message}) and left: ${problems.join("; ")}`);
        } else if (succeeded(result)) {
          const missing = host.installed(world, after);
          if (missing.length > 0) record("success-is-real", `install said ${result.status} but ${missing.join("; ")}`);
        } else if (result.incomplete_cleanup) {
          if (after.receipt === null && after.artifacts.length > 0) record("failure-keeps-journal", `rollback incomplete (${result.incomplete_cleanup.join(", ")}) and the receipt is gone`);
        } else if (problems.length > 0) {
          record("failure-leaves-no-residue", `install answered ${result.status}/${result.reason} and left: ${problems.join("; ")}`);
        }
      } else if (!thrown && result?.reason === "uninstalled" && problems.length > 0) {
        record("uninstall-claim-is-true", `uninstall answered "uninstalled" and left: ${problems.join("; ")}`);
      }
    }

    const recovered = await host.uninstall(world).catch((error) => ({ status: "threw", reason: error.message }));
    const final = host.snapshot(world);
    const toldKept = phase === "uninstall" && !thrown && !crashed && result?.status === "ok" && Array.isArray(result.kept) && result.kept.length > 0;
    const leftovers = toldKept
      ? [...final.registry.map((entry) => `a live token is still registered (${entry.slice(0, 8)})`), ...(final.configProblem ? [final.configProblem] : [])]
      : dirty(final);
    if (toldKept) {
      if (leftovers.length > 0) record("recovery-reaches-clean", `uninstall told the operator it kept ${result.kept.join(", ")} but ${leftovers.join("; ")}`);
    } else if (leftovers.length > 0 || !["ok", "denied"].includes(recovered.status) || (recovered.status === "denied" && recovered.reason !== "not_installed") || (recovered.kept && recovered.kept.length > 0)) {
      record("recovery-reaches-clean", `after uninstall (${recovered.status}/${recovered.reason}${recovered.kept?.length ? `, kept ${recovered.kept.join(", ")}` : ""}): ${leftovers.length ? leftovers.join("; ") : "nothing else left"}`);
    }
    return { violations, diverged, trace, crashed };
  } finally {
    fs.rmSync(world.root, { recursive: true, force: true });
  }
}

const signatureOf = (host, phase, violation) => `${violation.property} | ${host}/${phase} | ${violation.modes || "no fault"} | ${causeOf(violation.detail.replace(/\(install threw \([^)]*\)/g, "(install threw"))}`;

export async function sweep({ hostName, shard, shards, level2, onProgress }) {
  await installFaults();
  const host = await loadHost(hostName);
  const found = new Map();
  const errors = [];
  let runs = 0;
  const note = (scenario, phase, outcome) => {
    runs += 1;
    if (outcome.diverged) errors.push(`${hostName}/${scenario}/${phase}: trace diverged: ${outcome.diverged}`);
    for (const violation of outcome.violations) {
      const signature = signatureOf(hostName, phase, violation);
      const entry = found.get(signature) ?? { signature, property: violation.property, host: hostName, scenario, phase, count: 0, ops: [], example: violation };
      entry.count += 1;
      if (violation.opKinds && !entry.ops.includes(violation.opKinds) && entry.ops.length < 12) entry.ops.push(violation.opKinds);
      found.set(signature, entry);
    }
    if (onProgress) onProgress(runs);
  };
  for (const scenario of host.scenarios) {
    for (const phase of ["install", "uninstall"]) {
      const baseline = await exercise(host, scenario, phase, new Map(), null);
      note(scenario, phase, baseline);
      const trace = baseline.trace;
      const faultable = trace.flatMap((entry) => (entry.mutating ? [[entry.index, "crash"], [entry.index, "fail_before"], ...(entry.description.startsWith("open ") ? [] : [[entry.index, "fail_after"]])] : [[entry.index, "fail_before"]]));
      for (let n = 0; n < faultable.length; n += 1) {
        if (n % shards !== shard) continue;
        const [index, mode] = faultable[n];
        const outcome = await exercise(host, scenario, phase, new Map([[index, mode]]), trace);
        note(scenario, phase, outcome);
        if (!level2 || phase !== "install" || mode !== "fail_before" || outcome.crashed || !trace[index].mutating) continue;
        const second = outcome.trace;
        for (let j = index + 1; j < second.length; j += 1) {
          if (!second[j].mutating) continue;
          for (const mode2 of ["crash", "fail_before"]) {
            const nested = await exercise(host, scenario, phase, new Map([[index, mode], [j, mode2]]), second);
            note(scenario, phase, nested);
          }
        }
      }
    }
  }
  return { runs, findings: [...found.values()], errors };
}

export { exercise, isCrash };

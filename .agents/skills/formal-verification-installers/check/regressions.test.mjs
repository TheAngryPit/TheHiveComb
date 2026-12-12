import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { exercise } from "./explore.mjs";
import { arm, disarm, installFaults } from "./faults.mjs";
import { loadHost } from "./hosts.mjs";

await installFaults();

async function traceFor(hostName, scenario, phase) {
  const host = await loadHost(hostName);
  const result = await exercise(host, scenario, phase, new Map(), null);
  assert.deepEqual(result.violations, [], `${hostName}/${scenario}/${phase} baseline`);
  assert.equal(result.diverged, null);
  return { host, trace: result.trace };
}

const op = (trace, match) => {
  const found = trace.find((entry) => match(entry.description));
  assert.ok(found, `operation not found: ${trace.map((entry) => entry.description).join("\n")}`);
  return found.index;
};

async function assertRecovers(host, scenario, phase, schedule, trace) {
  const result = await exercise(host, scenario, phase, schedule, trace);
  assert.equal(result.diverged, null, result.diverged ?? "");
  assert.deepEqual(result.violations, [], JSON.stringify(result.violations, null, 2));
}

for (const hostName of ["claude", "codex"]) {
  test(`${hostName} leaves an operator's empty subfolder alone and can finish later`, async () => {
    const host = await loadHost(hostName);
    const world = host.make(hostName === "claude" ? "existing-config" : "nothing-yet");
    try {
      await host.install(world, true);
      const home = hostName === "claude" ? world.claudeHome : world.codexHome;
      const extra = path.join(home, "skills", "theangry-skills", "operator-notes");
      fs.mkdirSync(extra);
      const result = await host.uninstall(world);
      assert.equal(fs.existsSync(extra), true);
      assert.equal(result.reason, "uninstalled_with_leftovers");
      assert.ok(host.snapshot(world).receipt);
      fs.rmdirSync(extra);
      assert.equal((await host.uninstall(world)).reason, "uninstalled");
      assert.equal(host.snapshot(world).receipt, null);
    } finally {
      fs.rmSync(world.root, { recursive: true, force: true });
    }
  });

  test(`${hostName} never reports an unreadable directory as already gone`, async () => {
    const scenario = hostName === "claude" ? "existing-config" : "existing-config-and-hooks";
    const part = hostName === "claude" ? "plugin" : "skill";
    const { host, trace } = await traceFor(hostName, scenario, "uninstall");
    const target = op(trace, (line) => line === `lstat <world>/${hostName} home/skills/theangry-skills`);
    const world = host.make(scenario);
    try {
      await host.install(world, true);
      arm({ root: world.root, schedule: new Map([[target, "fail_before"]]), afterMutation: () => {} });
      const first = await host.uninstall(world).finally(disarm);
      assert.ok(first.kept.includes(`${part}_dir_unreadable_kept`));
      assert.ok(!first.removed.includes(`${part}_already_gone`), JSON.stringify(first.removed));
      assert.ok(host.snapshot(world).receipt);
      assert.equal((await host.uninstall(world)).reason, "uninstalled");
      assert.deepEqual(host.snapshot(world).artifacts, []);
      assert.equal(host.snapshot(world).receipt, null);
    } finally {
      fs.rmSync(world.root, { recursive: true, force: true });
    }
  });

  test(`${hostName} keeps the uninstall receipt when an owned file cannot be inspected`, async () => {
    const scenario = hostName === "claude" ? "existing-config" : "nothing-yet";
    const home = hostName === "claude" ? "claude home" : "codex home";
    const { host, trace } = await traceFor(hostName, scenario, "uninstall");
    const target = op(trace, (line) => line === `lstat <world>/${home}/skills/theangry-skills/SKILL.md`);
    await assertRecovers(host, scenario, "uninstall", new Map([[target, "fail_before"]]), trace);
  });
}

test("Claude keeps the receipt when its token file cannot be inspected", async () => {
  const { host, trace } = await traceFor("claude", "existing-config", "uninstall");
  const target = op(trace, (line) => line === "lstat <world>/gateway/installs/claude.token");
  await assertRecovers(host, "existing-config", "uninstall", new Map([[target, "fail_before"]]), trace);
});

test("the checker rejects a kept file left unreachable on the next uninstall", async () => {
  const { host, trace } = await traceFor("claude", "existing-config", "uninstall");
  const target = op(trace, (line) => line === "lstat <world>/gateway/installs/claude.token");
  const broken = {
    ...host,
    async uninstall(world) {
      const result = await host.uninstall(world);
      if (result.kept?.length) fs.unlinkSync(path.join(world.gatewayDir, "installs", "claude.json"));
      return result;
    },
  };
  const run = await exercise(broken, "existing-config", "uninstall", new Map([[target, "fail_before"]]), trace);
  assert.equal(run.diverged, null);
  assert.ok(run.violations.some((item) => item.property === "recovery-reaches-clean" && item.detail.includes("token_file")));
});

test("Claude keeps the receipt when an owned file read fails", async () => {
  const { host, trace } = await traceFor("claude", "existing-config", "uninstall");
  const target = op(trace, (line) => line === "readFile <world>/claude home/skills/theangry-skills/SKILL.md");
  await assertRecovers(host, "existing-config", "uninstall", new Map([[target, "fail_before"]]), trace);
});

test("an empty host file changed after interruption stays with a retryable receipt", async () => {
  const host = await loadHost("claude");
  const world = host.make("existing-config");
  try {
    await host.install(world, true);
    const file = path.join(world.claudeHome, "skills", "theangry-skills", "SKILL.md");
    const original = fs.readFileSync(file);
    fs.writeFileSync(file, "");
    const journal = path.join(world.gatewayDir, "installs", "claude.json");
    const receipt = JSON.parse(fs.readFileSync(journal, "utf8"));
    fs.writeFileSync(journal, JSON.stringify({ ...receipt, state: "installing" }));

    const first = await host.uninstall(world);
    assert.equal(first.reason, "uninstalled_with_leftovers");
    assert.equal(fs.readFileSync(file, "utf8"), "", "the empty operator file stays");
    assert.equal(fs.existsSync(journal), true, "the receipt remains for retry");

    fs.writeFileSync(file, original);
    const retry = await host.uninstall(world);
    assert.equal(retry.reason, "uninstalled");
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.existsSync(journal), false);
  } finally {
    fs.rmSync(world.root, { recursive: true, force: true });
  }
});

test("a crash after creating a skill file leaves an install that uninstall can recover", async () => {
  const { host, trace } = await traceFor("codex", "nothing-yet", "install");
  const target = op(trace, (line) => line.startsWith("handle.writeFile <world>/codex home/skills/theangry-skills/SKILL.md.theangry-"));
  await assertRecovers(host, "nothing-yet", "install", new Map([[target, "crash"]]), trace);
});

test("a crash after creating the Claude token file leaves an install that uninstall can recover", async () => {
  const { host, trace } = await traceFor("claude", "existing-config", "install");
  const target = op(trace, (line) => line.startsWith("handle.writeFile <world>/gateway/installs/claude.token.theangry-"));
  await assertRecovers(host, "existing-config", "install", new Map([[target, "crash"]]), trace);
});

test("a failed-after-write skill operation removes its partial install and allows retry", async () => {
  const { host, trace } = await traceFor("claude", "existing-config", "install");
  const target = op(trace, (line) => line.startsWith("handle.writeFile <world>/claude home/skills/theangry-skills/SKILL.md.theangry-"));
  await assertRecovers(host, "existing-config", "install", new Map([[target, "fail_after"]]), trace);
});

test("a crash while creating a new Codex config leaves no empty file", async () => {
  const { host, trace } = await traceFor("codex", "nothing-yet", "install");
  const target = op(trace, (line) => line.startsWith("handle.writeFile <world>/codex home/config.toml.theangry-"));
  await assertRecovers(host, "nothing-yet", "install", new Map([[target, "crash"]]), trace);
});

for (const hostName of ["claude", "codex"]) {
  test(`${hostName} rollback reports a failed directory cleanup and retry finishes`, async () => {
    const scenario = hostName === "claude" ? "existing-config" : "nothing-yet";
    const { host, trace } = await traceFor(hostName, scenario, "install");
    const primary = op(trace, (line) => line.startsWith(hostName === "claude" ? "spawn claude mcp add" : "spawn codex mcp list"));
    const first = await exercise(host, scenario, "install", new Map([[primary, "fail_before"]]), trace);
    assert.equal(first.diverged, null, first.diverged ?? "");
    const cleanup = op(first.trace, (line) => line === `rmdir <world>/${hostName === "claude" ? "claude home" : "codex home"}/skills/theangry-skills`);
    await assertRecovers(host, scenario, "install", new Map([[primary, "fail_before"], [cleanup, "fail_before"]]), first.trace);
  });
}

test("a failed-after-write new Codex config is removed and a later install succeeds", async () => {
  const { host, trace } = await traceFor("codex", "nothing-yet", "install");
  const target = op(trace, (line) => line.startsWith("handle.writeFile <world>/codex home/config.toml.theangry-"));
  await assertRecovers(host, "nothing-yet", "install", new Map([[target, "fail_after"]]), trace);
});

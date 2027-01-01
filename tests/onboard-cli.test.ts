import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("onboarding in a minimal dev install keeps native files and scopes intact", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "comb onboarding "));
  t.after(() => rm(home, { recursive: true, force: true }));
  const run = (...args: string[]) => spawnSync(process.execPath, ["dist/src/cli.js", "onboard", ...args], {
    env: { HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, "dev") }, encoding: "utf8"
  });
  const snapshot = () => readdir(home, { recursive: true }).then(list => list.sort());
  const empty = run();
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /0 skills/);
  assert.deepEqual(await snapshot(), []);
  const body = "private instructions";
  for (const dir of ["dev/skills", "other profile"]) {
    const folder = path.join(home, dir, "review");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "SKILL.md"), body, { mode: 0o600 });
  }
  const before = await snapshot();
  const custom = path.join(home, "other profile");
  const result = run("--json", "--root", "dev=" + custom);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!result.stdout.includes(body));
  const report = JSON.parse(result.stdout);
  assert.equal(report.skills.length, 1);
  assert.equal(report.skills[0].bindings[0].harness, "dev");
  assert.equal(report.access, "unverified");
  assert.equal(report.roots.length, 1);
  assert.equal(JSON.parse(run("--json").stdout).skills.length, 1);
  assert.equal(run("--root", "bad").status, 2);
  assert.equal(run("--root", "dev=" + custom, "--project", home).status, 2);
  assert.equal(run("--apply").status, 2);
  assert.equal(run("--list", "--json").status, 2);
  assert.ok(!run().stdout.includes("review"));
  assert.match(run("--list").stdout, /review/);
  assert.equal(await readFile(path.join(custom, "review/SKILL.md"), "utf8"), body);
  assert.deepEqual(await snapshot(), before);
});

test("one vault in two roles keeps both bindings and separate copies stay separate", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "comb overlap "));
  t.after(() => rm(home, { recursive: true, force: true }));
  for (const dir of ["native", "other"]) {
    const folder = path.join(home, dir, "check");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "SKILL.md"), "same content");
  }
  const native = path.join(home, "native");
  const result = spawnSync(process.execPath, ["dist/src/cli.js", "onboard", "--json",
    "--root", "test=" + native, "--root", "other=" + path.join(home, "other"), "--vault-root", native],
    { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.skills.length, 2);
  assert.equal(report.incomplete, false);
  assert.deepEqual(report.skills.flatMap((s: { bindings: { harness: string }[] }) =>
    s.bindings.map(b => b.harness)).sort(), ["Comb", "other", "test"]);
});

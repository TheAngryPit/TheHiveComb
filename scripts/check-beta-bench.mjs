import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Expected unpacked beta directory");
for (const bin of ["thehivecomb", "theangry-skills"]) {
  for (const suite of ["v1", "v2"]) {
    const result = execFileSync(path.join(root, "bin", bin), ["bench", "suite", "--suite", suite], { cwd: root, encoding: "utf8" });
    assert.match(result, new RegExp(`^${suite}:`));
  }
}
console.log("Both packaged CLI names validate benchmark suites v1 and v2");
const skills = path.join(root, "integrations/openclaw/skills");
const inventory = JSON.parse(execFileSync(path.join(root, "bin/thehivecomb"), [
  "onboard", "--root", "first=" + skills, "--root", "second=" + skills, "--json",
], { cwd: root, encoding: "utf8" }));
assert.equal(inventory.incomplete, false);
assert.equal(inventory.access, "unverified");
assert.deepEqual(inventory.skills.map(skill => skill.name), ["skill-vault"]);
assert.deepEqual(inventory.skills[0].bindings.map(binding => binding.harness).sort(), ["first", "second"]);

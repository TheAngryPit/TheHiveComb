import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, mkdtempDisposableSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkNativePaths } from "./check-native-paths.mjs";
import { installConsumer, pluginFiles } from "./package-consumer.mjs";

using work = mkdtempDisposableSync(path.join(os.tmpdir(), "thehivecomb-package-"));
const { consumer, env, packed } = installConsumer(path.resolve(import.meta.dirname, ".."), work.path);
const installed = path.join(consumer, "node_modules", "thehivecomb");
const run = (bin, ...args) => execFileSync(path.join(consumer, "node_modules", ".bin", bin), args, { cwd: consumer, env, encoding: "utf8" });

assert.match(run("thehivecomb", "--help"), /thehivecomb init/);
const existing = JSON.parse(run("thehivecomb", "onboard", "--root", "dev=" + path.join(work.path, "absent"), "--json"));
assert.deepEqual(existing.skills, []);
assert.equal(existing.roots[0].status, "missing");
assert.equal(existing.incomplete, true);
const version = JSON.parse(readFileSync(path.join(installed, "integrations/openclaw/package.json"), "utf8")).version;
assert.equal(run("thehivecomb", "--version").trim(), version);
assert.ok(readFileSync(path.join(installed, "integrations/hermes/plugin.yaml"), "utf8").includes(`version: "${version}"`));
assert.match(run("theangry-skills", "bench", "suite", "--suite", "v1"), /^v1:/);
assert.match(run("thehivecomb", "bench", "suite", "--suite", "v2"), /^v2:/);
accessSync(path.join(installed, "scripts/set-typesafe-key.sh"), constants.X_OK);
const nativeDir = path.join(installed, "dist/src/native");
assert.ok(WebAssembly.validate(readFileSync(path.join(nativeDir, "comb_engine.wasm"))));
if (["darwin", "linux"].includes(process.platform)) {
  const hook = path.join(nativeDir, `comb-hook-${process.platform}-${process.arch}`);
  accessSync(hook, constants.X_OK);
  checkNativePaths(hook);
  checkNativePaths(path.join(nativeDir, "comb_engine.wasm"));
}
for (const relative of ["docs/hermes.md", "docs/rosetta.md", "integrations/hermes/__init__.py", "integrations/hermes/plugin.yaml", "integrations/pi/README.md", "integrations/pi/connect.mjs", "integrations/pi/preload.mjs", "integrations/pi/roam-stdio.mjs", "integrations/pi/roam-grant.mjs", "integrations/pi/roam-vault.mjs", "integrations/pi/roam/binding.mjs", "integrations/pi/roam/binding.d.mts", "integrations/pi/roam/tools.mjs", "integrations/pi/roam/tools.d.mts", "integrations/pi/roam/README.md", "integrations/pi/roam/worker.ts", "integrations/pi/roam/plugin.ts", "integrations/pi/roam/plugin.json", "integrations/pi/roam/hook.mjs", "integrations/pi/roam/hook.d.mts", "integrations/pi/roam/gateway.mjs", "integrations/pi/roam/package.json", "integrations/pi/roam/tsconfig.json"]) {
  accessSync(path.join(installed, relative));
}
for (const file of pluginFiles) {
  accessSync(path.join(installed, "integrations/openclaw", file));
}
for (const page of ["README.md", "docs/README.md", "docs/releases/beta.9.2.md", "docs/releases/beta.9.3.md", "docs/releases/beta.9.4.md", "docs/onboarding.md"]) {
  const file = path.join(installed, page);
  const readme = readFileSync(file, "utf8");
  for (const [, target] of readme.matchAll(/\]\((?!https?:|#)([^)#]+)[#)]/g)) accessSync(path.join(path.dirname(file), target));
}
process.stdout.write(`installed ${packed.filename} offline: both CLI names, both benchmark suites, plugin files and README links OK\n`);

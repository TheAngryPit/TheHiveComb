import test from "node:test";
import assert from "node:assert/strict";
import { buildTermsPrompt, parseTermsAnswer } from "../src/vault/terms.js";

test("opt-in indexing asks for the triggering situation in each locale and keeps the existing bound", () => {
  const batch = [{ name: "office-card", description: "Damaged office card at reception.", hash: "x" }];
  const regular = buildTermsPrompt(batch, true, false);
  const richer = buildTermsPrompt(batch, true, true);
  assert.notEqual(regular, richer);
  assert.match(richer, /triggering situation/);
  assert.equal(buildTermsPrompt(batch, false, false), buildTermsPrompt(batch, false, true));
  const terms = (tag: string) => Array.from({length: 10}, (_, i) => tag + " " + i);
  const value = {c1: ["merge"], c2: ["swiftui"], s1: {en: terms("en"), "pt-PT": terms("pt"), de: terms("de")}};
  const result = parseTermsAnswer(JSON.stringify(value), batch, true);
  assert.equal(result.accepted.get("x")?.length, 24);
  assert.deepEqual(result.accepted.get("x")?.slice(-3), ["en 7", "pt 7", "de 7"]);
});

test("selective indexing rebuilds independently and rollback reads the earlier stores", async (t) => {
  const { mkdtemp, mkdir, writeFile, readFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const { readTerms, termsPath } = await import("../src/vault/terms.js");
  const names = ["THEHIVECOMB_ROSETTA", "THEHIVECOMB_ROSETTA_SELECTIVE", "THEHIVECOMB_ROSETTA_LOCALES"] as const;
  const prior = names.map(name => process.env[name]);
  const dir = await mkdtemp(join(tmpdir(), "comb-selective-store-"));
  t.after(async () => {
    names.forEach((name, i) => { if (prior[i] === undefined) delete process.env[name]; else process.env[name] = prior[i]; });
    await rm(dir, { recursive: true, force: true });
  });
  const gatewayDir = join(dir, "gateway");
  const vaultRoot = join(dir, "vault");
  await mkdir(gatewayDir, { mode: 0o700 });
  await mkdir(join(vaultRoot, "card"), { recursive: true });
  await writeFile(join(vaultRoot, "card", "SKILL.md"), "---\nname: card\ndescription: Help with damaged cards.\n---\n");
  const providerBin = join(dir, "provider");
  await writeFile(providerBin, `#!${process.execPath}\nconst input = require("node:fs").readFileSync(0, "utf8");\nconst selective = input.includes("triggering situation");\nconsole.log(JSON.stringify({result: JSON.stringify({c1:["merge"], c2:["swiftui"], s1:{en:[selective ? "broken card" : "card issue"], "pt-PT":["cartão danificado"], de:["karte beschädigt"]}})}));\n`, { mode: 0o700 });
  const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
  const index = (apply = false) => {
    const result = spawnSync(process.execPath, [cli, "v2", "gateway", "index", "--gateway-dir", gatewayDir, "--vault-root", vaultRoot, "--provider-bin", providerBin, "--json", ...(apply ? ["--apply"] : [])], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  };
  delete process.env.THEHIVECOMB_ROSETTA_LOCALES;
  process.env.THEHIVECOMB_ROSETTA = "1";
  delete process.env.THEHIVECOMB_ROSETTA_SELECTIVE;
  assert.equal(index(true).indexed, 1);
  const earlierPath = termsPath(gatewayDir);
  const earlierBytes = await readFile(earlierPath);
  process.env.THEHIVECOMB_ROSETTA_SELECTIVE = "1";
  assert.equal(index().to_index, 1);
  assert.equal(index(true).indexed, 1);
  assert.equal(index(true).calls, 0);
  assert.ok([...await readTerms(gatewayDir)].some(([, entry]) => entry.terms.includes("broken card")));
  assert.deepEqual(await readFile(earlierPath), earlierBytes);
  delete process.env.THEHIVECOMB_ROSETTA_SELECTIVE;
  assert.ok([...await readTerms(gatewayDir)].some(([, entry]) => entry.terms.includes("card issue")));
  process.env.THEHIVECOMB_ROSETTA = "0";
  const normalPath = termsPath(gatewayDir);
  process.env.THEHIVECOMB_ROSETTA_SELECTIVE = "1";
  assert.equal(termsPath(gatewayDir), normalPath);
});

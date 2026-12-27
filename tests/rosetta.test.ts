import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OwnerVault } from "../src/vault/skills.js";
import { buildTermsPrompt, parseTermsAnswer } from "../src/vault/terms.js";
import { indexVault } from "../src/gateway/index-command.js";
import { readTerms, termsPath } from "../src/vault/terms.js";
import { answerPreload } from "../src/gateway/preload.js";
import { privateKey } from "./fixtures/system-one.js";

test("the multilingual index asks for everyday phrases in three languages", () => {
  const request = buildTermsPrompt([], true);
  for (const language of ["Portuguese", "German", "English"]) assert.ok(request.includes(language));
  assert.ok(!buildTermsPrompt([], false).includes("German"));
});

test("revision and manual permissions bound the language index", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "comb-languages-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  async function add(name: string, body: string, manual = false) {
    await mkdir(join(dir, name), { recursive: true });
    await writeFile(
      join(dir, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Check the dashboard.\ndisable-model-invocation: ${manual}\n---\n## Use When\n${body}\n`,
    );
  }
  await add("visible", "Review file permissions and security.");
  await add("manual", "Review file permissions and security.", true);
  const vault = new OwnerVault(dir, undefined, undefined, true);
  await vault.refresh(true);
  for (const q of ["Sicherheit der Datei prüfen", "rever segurança do ficheiro"]) {
    assert.deepEqual(
      vault.search(q, 10).candidates.map((x) => x.name),
      ["visible"],
    );
    assert.deepEqual(vault.search(q, 10, (s) => s.name === "manual").candidates, []);
  }
  assert.ok("skill" in vault.byName("manual"));
  await add("visible", "Schedule a conference.");
  await vault.refresh(true);
  assert.deepEqual(vault.search("rever segurança do ficheiro", 10).candidates, []);
});

test("a hidden document cannot change visible Rosetta scores", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "comb-scope-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const vault = new OwnerVault(dir, undefined, undefined, true);
  async function add(name: string, word: string) {
    await mkdir(join(dir, name));
    await writeFile(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: Check ${word} events\n---\n`);
    await vault.refresh(true);
    return vault.search("payment events", 3, (s) => s.folder === "visible").candidates[0]?.score;
  }
  const score = await add("visible", "payment");
  assert.ok(score);
  assert.equal(await add("hidden", "shipping"), score);
});

test("the approved indexing command skips manual skills, reuses revisions and keeps the previous store separate", async (t) => {
  const prior = process.env.THEHIVECOMB_ROSETTA;
  const dir = await mkdtemp(join(tmpdir(), "comb-reindex-"));
  t.after(async () => {
    if (prior === undefined) delete process.env.THEHIVECOMB_ROSETTA;
    else process.env.THEHIVECOMB_ROSETTA = prior;
    await rm(dir, { recursive: true, force: true });
  });
  const gatewayDir = join(dir, "gateway");
  await mkdir(gatewayDir, { mode: 0o700 });
  const vaultRoot = join(dir, "vault");
  for (const name of ["automatic", "manual"]) {
    await mkdir(join(vaultRoot, name), { recursive: true });
    await writeFile(
      join(vaultRoot, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: Tune noisy alerts.\ndisable-model-invocation: ${name === "manual"}\n---\nbody\n`,
    );
  }
  const providerBin = join(dir, "stand-in");
  await writeFile(
    providerBin,
    `#!${process.execPath}
const input = require("node:fs").readFileSync(0,"utf8");
if (input.includes('"name":"manual"') || !input.includes("German")) process.exit(1);
console.log(JSON.stringify({ result: JSON.stringify({ c1:["merge"],c2:["swiftui"],s1:{en:["false positives"],de:["falscher alarm"],"pt-PT":["ruído noturno"]} }) }));
`,
    { mode: 0o700 },
  );
  const options = {
    gatewayDir,
    vaultRoot,
    providerBin,
    model: null,
    batchSize: null,
    maxCalls: null,
    provider: "claude",
  };
  process.env.THEHIVECOMB_ROSETTA = "0";
  const old = termsPath(gatewayDir);
  process.env.THEHIVECOMB_ROSETTA = "1";
  assert.notEqual(termsPath(gatewayDir), old);
  const preview = await indexVault(options, false);
  assert.equal(preview.to_index, 1);
  assert.equal(preview.manual_skipped, 1);
  assert.equal((await readTerms(gatewayDir)).size, 0);
  assert.equal((await indexVault(options, true)).indexed, 1);
  assert.equal((await indexVault(options, true)).calls, 0);
  const vault = new OwnerVault(vaultRoot, undefined, () => readTerms(gatewayDir));
  await vault.refresh(true);
  assert.equal(vault.search("falscher alarm", 1).candidates[0]?.name, "automatic");
  await writeFile(
    join(vaultRoot, "automatic", "SKILL.md"),
    "---\nname: automatic\ndescription: Create a timetable.\n---\n",
  );
  await vault.refresh(true);
  assert.equal(vault.search("falscher alarm", 1).candidates.length, 0);
  assert.equal((await indexVault(options, false)).to_index, 1);
  process.env.THEHIVECOMB_ROSETTA = "0";
  assert.equal((await readTerms(gatewayDir)).size, 0);
});

test("focus is limited to authorized metadata and never approves a preload", async () => {
  const key = await privateKey();
  const skills = Array.from({ length: 227 }, (_, i) => ({ name: "garden-" + i, full: "Planting schedule." }));
  const calls: string[][] = [];
  const fetchImpl: typeof fetch = async (_, options) => {
    const req = JSON.parse(String(options?.body));
    calls.push(Object.keys(req.state.skills));
    return new Response("{}", { status: 503 });
  };
  const ask = (shortlist: boolean) =>
    answerPreload(
      "Wie pflege ich meine Tomaten?",
      skills,
      () => assert.fail("unauthorized load"),
      {
        provider: "typesafe",
        model: "jev-latest",
        key_file: key,
        ...(shortlist ? { shortlist: true as const } : {}),
        progressive: true,
      },
      { focus: ["invisible", "garden-1"], signal: AbortSignal.timeout(2000), fetchImpl },
    );
  assert.equal((await ask(false)).status, "no");
  assert.deepEqual(calls, []);
  assert.equal((await ask(true)).status, "no");
  assert.deepEqual(calls, []);
});

test("additional languages cannot supply instructions or paths", () => {
  const old = process.env.THEHIVECOMB_ROSETTA_LOCALES;
  try {
    process.env.THEHIVECOMB_ROSETTA_LOCALES = "ja,fr,sw";
    assert.match(buildTermsPrompt([], true), /ja, fr, sw/);
    process.env.THEHIVECOMB_ROSETTA_LOCALES = "../fr";
    assert.throws(() => buildTermsPrompt([], true), /invalid_rosetta_locales/);
  } finally {
    if (old === undefined) delete process.env.THEHIVECOMB_ROSETTA_LOCALES;
    else process.env.THEHIVECOMB_ROSETTA_LOCALES = old;
  }
});

test("an incidental number alone cannot select a numbered procedure in free text", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "comb-numeric-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "form-459"));
  await writeFile(join(dir, "form-459", "SKILL.md"), "---\nname: form-459\ndescription: City permits.\n---\n");
  const vault = new OwnerVault(dir, undefined, undefined, true);
  await vault.refresh(true);
  assert.deepEqual(vault.search("Quanto dá 459 menos 301?", 3).candidates, []);
  assert.equal(vault.search("form-459", 1).candidates[0]?.name, "form-459");
  assert.equal(vault.search("459", 1).candidates[0]?.name, "form-459");
});

test("descriptive searches distinguish otherwise identical numbered procedures", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "comb-numbered-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of ["form-459", "form-460"]) {
    await mkdir(join(dir, name));
    await writeFile(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: City permits procedure.\n---\n`);
  }
  const vault = new OwnerVault(dir, undefined, undefined, true);
  await vault.refresh(true);
  for (const name of ["form-459", "form-460"]) {
    const number = name.slice(-3);
    assert.equal(vault.search(`city permits form ${number}`, 1).candidates[0]?.name, name);
    assert.deepEqual(vault.search(`city permits form ${number}`, 10, s => s.name !== name).candidates.map(s => s.name),
      [name === "form-459" ? "form-460" : "form-459"]);
  }
  assert.deepEqual(vault.search("unrelated 460", 10).candidates, []);
  assert.deepEqual(vault.search("459 460", 10).candidates.map(s => s.name).sort(), ["form-459", "form-460"]);
  assert.deepEqual(vault.search("459 460", 10, s => s.name !== "form-459").candidates.map(s => s.name), ["form-460"]);
  assert.deepEqual(vault.search("459 + 460", 10).candidates, []);
});

test("translated searches use the number only within permitted text matches", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "comb-numbered-translation-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of ["security-459", "security-460", "finance-460"]) {
    await mkdir(join(dir, name));
    await writeFile(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: Office procedures.\n---\n`);
  }
  const vault = new OwnerVault(dir, undefined, undefined, true);
  await vault.refresh(true);
  for (const query of ["Sicherheit 460", "segurança 460", "security 460"]) {
    assert.deepEqual(vault.search(query, 10).candidates.map(s => s.name), ["security-460", "security-459"]);
    assert.deepEqual(vault.search(query, 10, s => s.name !== "security-460").candidates.map(s => s.name), ["security-459"]);
  }
});

test("partial scans block indexing before planning any provider calls", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "partial-index-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const vaultRoot = join(dir, "vault");
  await mkdir(join(vaultRoot, "invalid", "SKILL.md"), { recursive: true });
  const result = await indexVault(
    {
      gatewayDir: join(dir, "gateway"),
      vaultRoot,
      providerBin: null,
      model: null,
      batchSize: null,
      maxCalls: null,
      provider: "claude",
    },
    false,
  );
  assert.equal(result.reason, "incomplete_vault_scan");
});

test("incomplete language groups must not claim a revision", () => {
  const old = process.env.THEHIVECOMB_ROSETTA;
  try {
    process.env.THEHIVECOMB_ROSETTA = "1";
    const batch = [{ name: "example", description: "review", hash: "v" }];
    const parse = (s1: unknown) => parseTermsAnswer(JSON.stringify({ c1: ["merge"], c2: ["swiftui"], s1 }), batch);
    assert.deepEqual(parse(["only english"]).missing, ["v"]);
    assert.deepEqual(parse({ en: ["plan"], "pt-PT": ["plano"], de: [] }).missing, ["v"]);
    assert.deepEqual(parse({ en: ["plan"], "pt-PT": ["plano"], de: ["entwurf"] }).missing, []);
  } finally {
    if (old === undefined) delete process.env.THEHIVECOMB_ROSETTA;
    else process.env.THEHIVECOMB_ROSETTA = old;
  }
});

test("exact numeric identifiers stay searchable without routing calculations or exposing restricted skills", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "comb-numeric-"));
  t.after(() => rm(dir, {recursive:true, force:true}));
  for (const name of ["3-2-1", "24-7", "3-2", "backups"]) {
    await mkdir(join(dir, name));
    await writeFile(join(dir, name, "SKILL.md"),
      `---\nname: ${name}\ndescription: 3-2-1 backup procedure.\ndisable-model-invocation: ${name === "3-2"}\n---\n`);
  }
  const vault = new OwnerVault(dir, undefined, undefined, true);
  await vault.refresh(true);
  for (const name of ["3-2-1", "24-7"]) {
    assert.deepEqual(vault.search(name, 10).candidates.map(s => s.name), [name]);
    assert.deepEqual(vault.search(name, 10, s => s.name !== name).candidates, []);
    assert.deepEqual(vault.discover(name), []);
  }
  for (const q of ["3-2", "What is 3-2-1?", "24 - 7", "3 - 2"]) {
    assert.deepEqual(vault.search(q, 10).candidates, []);
  }
});

test("bare dates and ranges can match a complete visible identifier without routing arithmetic", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "comb-literal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, ids] of [["audit", "2026-12-27, 401-403 and 2026/12/27"], ["other", "2026-12-26 and 1401-4030"], ["manual", "401-403"]] as const) {
    await mkdir(join(dir, name));
    await writeFile(join(dir, name, "SKILL.md"), `---\nname: ${name}\ndescription: Check ${ids}.\ndisable-model-invocation: ${name === "manual"}\n---\n`);
  }
  const vault = new OwnerVault(dir, undefined, undefined, true);
  await vault.refresh(true);
  for (const literal of ["401-403", "2026-12-27", "2026/12/27"]) {
    assert.deepEqual(vault.search(literal, 5).candidates.map(s => s.name), ["audit"]);
    assert.deepEqual(vault.search(literal, 5, s => s.name !== "audit").candidates, []);
    assert.deepEqual(vault.discover(literal), []);
  }
  for (const q of ["2026-12", "401 - 403", "Calculate 401-403", "Quanto dá 401-403?", "Was ist 401-403?"]) {
    assert.deepEqual(vault.search(q, 5).candidates, []);
  }
});

test("format-only instructions do not turn simple calculations into skill recommendations", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "comb-arithmetic-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "layout"));
  await writeFile(
    join(dir, "layout", "SKILL.md"),
    "---\nname: layout\ndescription: Check lines and document layout.\n---\n",
  );
  const vault = new OwnerVault(dir, undefined, undefined, true);
  await vault.refresh(true);
  for (const q of [
    "What is 23 times 5? Answer in three lines.",
    "Quanto dá 52 ÷ 2? Responde em duas linhas.",
    "Was ist 52 minus 3? Antworte in zwei Zeilen.",
  ]) {
    assert.equal(vault.search(q, 3).candidates.length, 0);
    assert.equal(vault.discover(q).length, 0);
  }
  for (const q of ["What is 9 + 1? Check document layout.", "Compare layout in 4 + 8 columns", "lines"]) {
    assert.equal(vault.search(q, 1).candidates[0]?.name, "layout");
  }
});

test("opted-in Rosetta preserves authorized multilingual matches in oversized Jev requests", async () => {
  const skills = Array.from({ length: 227 }, (_, i) => ({
    name: "garden-" + i, full: i === 1 ? "Planting schedule." : i === 2 ? "Invoice assistance." : "Packing checklist.",
  }));
  const key = await privateKey();
  const calls: string[][] = [];
  const fetchImpl: typeof fetch = async (_, options) => {
    calls.push(Object.keys(JSON.parse(String(options?.body)).state.skills));
    return new Response("{}", { status: 503 });
  };
  const ask = (message: string, focus: string[], progressive = true) => answerPreload(
    message, skills, () => assert.fail("no body without approval"),
    { provider: "typesafe", model: "jev-latest", key_file: key, shortlist: true, ...(progressive ? { progressive: true as const } : {}) },
    { focus, rosetta: true, signal: AbortSignal.timeout(2000), fetchImpl },
  );
  const matches = ["invisible", "garden-1", "garden-1"];
  assert.equal((await ask("Wie pflege ich meine Tomaten?", matches, false)).status, "no");
  assert.equal((await ask("Wie pflege ich meine Tomaten?", ["invisible"])).status, "no");
  assert.equal((await ask("Packing", matches)).status, "no");
  for (const skill of skills.slice(3, 203)) skill.full = "Packing checklist for shipment.";
  assert.equal((await ask("shipment", matches)).status, "no");
  assert.equal(calls.length, 0);
  assert.equal((await ask("Wie pflege ich meine Tomaten?", matches)).status, "error");
  assert.deepEqual(calls[0], ["garden-1"]);
  assert.equal((await ask("invoice", matches)).status, "error");
  assert.deepEqual(calls[1].sort(), ["garden-1", "garden-2"]);
});

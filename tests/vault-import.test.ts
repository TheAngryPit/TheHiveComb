import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { importSkill } from "../src/vault/import.js";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "comb-import-test-"));
  const source = path.join(root, "source", "demo");
  const vault = path.join(root, "vault");
  await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, "SKILL.md"), "---\nname: demo\ndescription: test\n---\n# Demo\n");
  return { root, source: path.join(root, "source"), skill: source, vault };
}

test("local import previews, then publishes one validated skill", async () => {
  const f = await fixture();
  try {
    const preview = await importSkill([f.source, "--vault-root", f.vault]);
    assert.equal(preview.status, "preview");
    assert.ok("skills" in preview);
    assert.deepEqual(preview.skills, ["demo"]);
    await assert.rejects(fs.access(path.join(f.vault, "demo")));
    await assert.rejects(fs.access(f.vault));
    await fs.mkdir(f.vault);
    await assert.rejects(importSkill([f.source, "--vault-root"]), /requires a path/);
    const result = await importSkill([f.source, "--vault-root", f.vault, "--apply"]);
    assert.equal(result.status, "imported");
    assert.match(await fs.readFile(path.join(f.vault, "demo", "SKILL.md"), "utf8"), /name: demo/);
  } finally { await fs.rm(f.root, { recursive: true, force: true }); }
});

test("rejects overwrite and malformed skills without partial destination", async () => {
  const f = await fixture();
  try {
    await fs.mkdir(path.join(f.vault, "demo"), { recursive: true });
    await assert.rejects(importSkill([f.source, "--vault-root", f.vault, "--apply"]), /already exists/);
    await fs.rm(path.join(f.vault, "demo"), { recursive: true });
    await fs.writeFile(path.join(f.skill, "SKILL.md"), "plain text");
    await assert.rejects(importSkill([f.source, "--vault-root", f.vault, "--apply"]), /frontmatter/);
    await assert.rejects(fs.access(path.join(f.vault, "demo")));
  } finally { await fs.rm(f.root, { recursive: true, force: true }); }
});

test("remote sources preview without invoking network tools", async () => {
  const f = await fixture();
  try {
    const result = await importSkill(["clawhub:sample", "--vault-root", f.vault]);
    assert.equal(result.status, "preview");
    assert.ok("requires_apply" in result);
    assert.equal(result.requires_apply, true);
    await assert.rejects(fs.access(f.vault));
    await assert.rejects(importSkill(["skills:../repo", "--vault-root", f.vault, "--apply"]), /Expected skills/);
    await assert.rejects(importSkill(["clawhub:../x", "--vault-root", f.vault, "--apply"]), /Invalid ClawHub/);
  } finally { await fs.rm(f.root, { recursive: true, force: true }); }
});

test("rejects symlinks nested inside a skill", async () => {
  const f = await fixture();
  try {
    await fs.mkdir(f.vault);
    await fs.mkdir(path.join(f.skill, "references"));
    await fs.symlink(path.join(f.root, "missing"), path.join(f.skill, "references", "outside.md"));
    await assert.rejects(importSkill([f.source, "--vault-root", f.vault, "--apply"]), /Symlinks are not allowed/);
  } finally { await fs.rm(f.root, { recursive: true, force: true }); }
});

test("rejects traversal names and unknown flags", async () => {
  const f = await fixture();
  try {
    await assert.rejects(importSkill([f.source, "--vault-root", f.vault, "--skill", "../demo"]), /Invalid skill name/);
    await assert.rejects(importSkill([f.source, "--vault-root", f.vault, "--surprise"]), /Unknown option/);
  } finally { await fs.rm(f.root, { recursive: true, force: true }); }
});

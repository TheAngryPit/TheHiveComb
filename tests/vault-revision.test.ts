import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OwnerVault } from "../src/vault/skills.js";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const revision = (body: Buffer, resources: Array<[string, string]>) => `sha256:${digest([
  `SKILL.md\0${digest(body)}\n`, ...resources.map(([name, hash]) => `${name}\0${hash}\n`),
].sort().join(""))}`;

test("revision evidence preserves complete, missing, and recovered resource hashes", async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vault-revision-")));
  try {
    const dir = path.join(root, "demo");
    await fs.mkdir(dir);
    const body = Buffer.from("---\nname: demo\ndescription: revision test\n---\nhello\n");
    await fs.writeFile(path.join(dir, "SKILL.md"), body);
    await fs.writeFile(path.join(dir, "a.txt"), "alpha");
    await fs.writeFile(path.join(dir, "b.txt"), "bravo");
    const vault = new OwnerVault(root);
    await vault.refresh();
    const skill = vault.all()[0];
    assert.ok(skill);
    const complete = revision(body, [["a.txt", digest("alpha")], ["b.txt", digest("bravo")]]);
    assert.deepEqual(await vault.revisionEvidence(skill), {revision: complete, revisionStatus: "complete"});
    assert.equal(await vault.bundleRevision(skill), complete);
    await fs.unlink(path.join(dir, "a.txt"));
    const partial = revision(body, [["a.txt", "size:5"], ["b.txt", digest("bravo")]]);
    assert.deepEqual(await vault.revisionEvidence(skill), {revision: partial, revisionStatus: "partial"});
    assert.equal(await vault.bundleRevision(skill), partial);
    await fs.writeFile(path.join(dir, "a.txt"), "omega");
    const recovered = revision(body, [["a.txt", digest("omega")], ["b.txt", digest("bravo")]]);
    assert.deepEqual(await vault.revisionEvidence(skill), {revision: recovered, revisionStatus: "complete"});
    assert.equal(await vault.bundleRevision(skill), recovered);
    skill.resourcesComplete = false;
    assert.deepEqual(await vault.revisionEvidence(skill), {revision: recovered, revisionStatus: "partial"});
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});

test("a transient read failure produces partial evidence with the recovered full revision", async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vault-retry-")));
  try {
    const dir = path.join(root, "demo");
    await fs.mkdir(dir);
    const body = Buffer.from("---\nname: demo\ndescription: revision test\n---\nhello\n");
    await fs.writeFile(path.join(dir, "SKILL.md"), body);
    await fs.writeFile(path.join(dir, "a.txt"), "alpha");
    await fs.writeFile(path.join(dir, "b.txt"), "bravo");
    const vault = new OwnerVault(root);
    await vault.refresh();
    const skill = vault.all()[0];
    assert.ok(skill);
    const originalOpen = fs.open.bind(fs);
    const listing = t.mock.method(fs, "readdir");
    const open = t.mock.method(fs, "open");
    open.mock.mockImplementationOnce(originalOpen, 0);
    open.mock.mockImplementationOnce(async () => { throw new Error("transient"); }, 1);
    open.mock.mockImplementationOnce(async (file, flags, mode) => {
      assert.equal(listing.mock.callCount(), 2);
      return originalOpen(file, flags, mode);
    }, 2);
    const expected = revision(body, [["a.txt", digest("alpha")], ["b.txt", digest("bravo")]]);
    assert.deepEqual(await vault.revisionEvidence(skill), {revision: expected, revisionStatus: "partial"});
    assert.equal(open.mock.callCount(), 4);
  } finally {
    t.mock.restoreAll();
    await fs.rm(root, {recursive: true, force: true});
  }
});

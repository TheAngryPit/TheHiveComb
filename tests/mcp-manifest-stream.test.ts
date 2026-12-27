import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { build } from "../src/vault/mcp-skills.js";
import { OwnerVault } from "../src/vault/skills.js";

test("manifest diagnostics keep file and unreadable precedence after the size limit", async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "manifest-stream-")));
  try {
    const dir = path.join(root, "sample");
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "SKILL.md"), "---\nname: sample\ndescription: test\n---\n");
    for (let i = 0; i < 5; i++) await fs.writeFile(path.join(dir, `${i}.png`), Buffer.alloc(4 * 1024 * 1024));
    await fs.writeFile(path.join(dir, "z.txt"), Buffer.from([0]));
    await fs.writeFile(path.join(dir, "zz.txt"), "valid");
    const vault = new OwnerVault(root);
    await vault.refresh(true);
    const skill = vault.all()[0]!;
    assert.deepEqual(await build(vault, skill), { unfit: "binary_file", file: "z.txt" });
    await fs.unlink(path.join(dir, "zz.txt"));
    assert.deepEqual(await build(vault, skill), { unfit: "unreadable" });
    await fs.writeFile(path.join(dir, "zz.txt"), "valid");
    let calls = 0;
    const current = vault.stillCurrent.bind(vault);
    vault.stillCurrent = async (row) => ++calls === 2 ? false : current(row);
    assert.deepEqual(await build(vault, skill), { unfit: "unreadable" });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

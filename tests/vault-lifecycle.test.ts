import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OwnerVault } from "../src/vault/skills.js";
import { handleVaultMcp } from "../src/vault/mcp.js";

function contentOf(response: unknown) {
  assert.ok(response && typeof response === "object" && "result" in response);
  const result = response.result;
  assert.ok(result && typeof result === "object" && "structuredContent" in result);
  const content = result.structuredContent;
  assert.ok(content && typeof content === "object" && "status" in content);
  return content;
}

test("loading by name immediately after an edit returns the current authorized instructions", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vault-current-"));
  try {
    const dir = path.join(root, "example");
    await fs.mkdir(dir);
    const file = path.join(dir, "SKILL.md");
    await fs.writeFile(file, "---\nname: example\n---\nold body");
    const vault = new OwnerVault(root);
    await vault.refresh(true);
    await fs.writeFile(file, "---\nname: example\n---\nnew body");
    const response = await handleVaultMcp(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "load", arguments: { name: "example" } } },
      vault,
    );
    const content = contentOf(response);
    assert.equal(content.status, "ok");
    assert.ok("body" in content && typeof content.body === "string");
    assert.match(content.body, /new body/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("a revoked skill stays unavailable after its instructions change", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vault-permission-"));
  try {
    const dir = path.join(root, "example");
    await fs.mkdir(dir);
    const file = path.join(dir, "SKILL.md");
    await fs.writeFile(file, "---\nname: example\n---\nold body");
    const vault = new OwnerVault(root);
    await vault.refresh(true);
    await fs.writeFile(file, "---\nname: example\n---\nnew body");
    const response = await handleVaultMcp(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "load", arguments: { name: "example" } } },
      vault,
      undefined,
      { allow: () => false },
    );
    const content = contentOf(response);
    assert.notEqual(content.status, "ok");
    assert.equal("body" in content, false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("a resource read that loses permission during I/O returns no content or usage", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vault-read-revoke-"));
  try {
    const dir = path.join(root, "example");
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "SKILL.md"), "---\nname: example\n---\nbody");
    await fs.writeFile(path.join(dir, "guide.txt"), "private");
    const vault = new OwnerVault(root);
    await vault.refresh(true);
    const resource = vault.all()[0]!.resources[0]!;
    const read = vault.readResource.bind(vault);
    let allowed = true;
    vault.readResource = async (handle) => {
      const result = await read(handle);
      allowed = false;
      return result;
    };
    let uses = 0;
    const response = await handleVaultMcp(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_resource", arguments: { handle: resource.handle } } },
      vault,
      () => {
        uses++;
      },
      { allow: () => allowed },
    );
    const content = contentOf(response);
    assert.notEqual(content.status, "ok");
    assert.equal("content" in content, false);
    assert.equal(uses, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('a changed parent cannot expose its old resource handle', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-parent-'));
  try {
    const dir = path.join(root, 'example');
    await fs.mkdir(dir);
    const file = path.join(dir, 'SKILL.md');
    await fs.writeFile(file, '---\nname: example\ndescription: Example\n---\nold');
    await fs.writeFile(path.join(dir, 'guide.txt'), 'private');
    const vault = new OwnerVault(root);
    await vault.refresh(true);
    const handle = vault.all()[0]!.resources[0]!.handle;
    await fs.writeFile(file, '---\nname: example\ndescription: Example\ndisable-model-invocation: true\n---\nnew');
    let uses = 0;
    const result = contentOf(await handleVaultMcp({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'read_resource',arguments:{handle}}},vault,()=>{ uses++; }));
    assert.notEqual(result.status, 'ok');
    assert.equal('content' in result, false);
    assert.equal(uses, 0);
  } finally { await fs.rm(root, {recursive:true,force:true}); }
});

test('a warm native manifest never returns the old parent after it changes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vault-native-parent-'));
  try {
    const dir = path.join(root, 'example');
    await fs.mkdir(dir);
    const file = path.join(dir, 'SKILL.md');
    await fs.writeFile(file, '---\nname: example\ndescription: Example\n---\nold');
    const vault = new OwnerVault(root);
    await vault.refresh(true);
    await fs.writeFile(file, '---\nname: example\ndescription: Example\ndisable-model-invocation: true\n---\nnew');
    let uses = 0;
    const reply = await handleVaultMcp({jsonrpc:'2.0',id:1,method:'resources/read',params:{uri:'skill://example/SKILL.md',_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28'}}},vault,()=>{uses++;});
    assert.ok(reply && typeof reply === 'object');
    assert.ok('error' in reply);
    assert.equal(uses, 0);
  } finally { await fs.rm(root, {recursive:true,force:true}); }
});

test("a folder alias cannot keep an old hint visible when SKILL.md becomes a symlink", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vault-alias-"));
  try {
    const dir = path.join(root, "vault");
    const entry = path.join(dir, "guide");
    const source = path.join(root, "source");
    const replacement = path.join(root, "replacement");
    for (const folder of [dir, source, replacement]) await fs.mkdir(folder);
    const file = path.join(source, "SKILL.md");
    await fs.writeFile(file, "---\nname: guide\n---\noriginal");
    await fs.symlink(file, path.join(replacement, "SKILL.md"));
    await fs.symlink(source, entry);
    const vault = new OwnerVault(dir);
    await vault.refreshForDecision();
    assert.deepEqual(vault.hintLibrary().map(s => s.name), ["guide"]);
    await fs.unlink(entry);
    await fs.symlink(replacement, entry);
    await vault.refreshForDecision();
    assert.deepEqual(vault.hintLibrary(), []);
    assert.equal(vault.scanComplete(), false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("a scan with eight available file handles keeps every readable skill and attachment", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vault-batch-"));
  try {
    for (let i = 0; i < 40; i++) {
      const dir = path.join(root, "guide-" + i);
      await fs.mkdir(dir);
      await fs.writeFile(path.join(dir, "SKILL.md"), "Guide " + i);
      await fs.writeFile(path.join(dir, "reference.md"), "Example " + i);
    }
    const open = fs.open;
    let active = 0;
    t.mock.method(fs, "open", async (...args: Parameters<typeof open>) => {
      if (active >= 8) throw Object.assign(new Error("descriptor limit"), { code: "EMFILE" });
      active++;
      const handle = await open(...args);
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        active--;
      };
      return handle;
    });
    const vault = new OwnerVault(root);
    await vault.refresh();
    assert.equal(vault.scanComplete(), true);
    assert.equal(vault.count(), 40);
    for (const skill of vault.all()) {
      assert.deepEqual(skill.resources.map(r => r.path), ["reference.md"]);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

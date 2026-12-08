#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pluginRoot = path.join(repoRoot, "integrations/openclaw");
const packageName = "thehivecomb";
const pluginId = "theangry-skills";
const shippedFiles = ["package.json", "openclaw.plugin.json", "index.js", "hint.js", "skills/skill-vault/SKILL.md"];

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const sorted = (list) => [...list].sort();

const work = mkdtempSync(path.join(os.tmpdir(), "plugin-consumer-"));
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toLowerCase().startsWith("npm_"))),
  npm_config_cache: path.join(work, "npm-cache"),
  npm_config_update_notifier: "false",
};
const npmCli = /\.[cm]?js$/.test(process.env.npm_execpath ?? "") ? process.env.npm_execpath : undefined;
const npm = (args, cwd) =>
  execFileSync(npmCli ? process.execPath : "npm", npmCli ? [npmCli, ...args] : args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const realFetch = globalThis.fetch;
const networkCalls = [];

try {
  const packed = JSON.parse(npm(["pack", "--json", "--ignore-scripts", "--pack-destination", work], pluginRoot))[0];
  const packedPaths = packed.files.map((file) => file.path);
  assert.deepEqual(sorted(packedPaths), sorted([...shippedFiles, "README.md"]), "the tarball must hold exactly the shipped files: check \"files\" in integrations/openclaw/package.json");
  for (const file of shippedFiles) assert.ok(packedPaths.includes(file), `npm pack left ${file} out of the tarball: add it to the plugin folder or to "files" in integrations/openclaw/package.json`);

  const consumer = path.join(work, "consumer");
  mkdirSync(consumer);
  writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ name: "plugin-consumer", version: "0.0.0", private: true }));
  npm(["install", "--offline", "--no-audit", "--no-fund", "--ignore-scripts", path.join(work, packed.filename)], consumer);

  const installed = path.join(consumer, "node_modules", packageName);
  assert.ok(existsSync(installed), `installing the tarball put nothing at node_modules/${packageName}: the package name in integrations/openclaw/package.json must be "${packageName}"`);

  const pkg = readJson(path.join(installed, "package.json"));
  assert.equal(pkg.name, packageName);
  assert.match(pkg.openclaw?.compat?.pluginApi ?? "", /^>=[1-9]\d{3}\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-(0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(\.(0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?$/, "openclaw.compat.pluginApi must be exactly a version floor such as >=2026.11.10");
  assert.ok(Array.isArray(pkg.openclaw?.extensions) && pkg.openclaw.extensions.length > 0, "openclaw.extensions must name the entry file");
  for (const extension of pkg.openclaw.extensions) assert.ok(existsSync(path.join(installed, extension)), `the entry ${extension} is missing from the installed package`);

  const manifest = readJson(path.join(installed, "openclaw.plugin.json"));
  assert.equal(manifest.id, pluginId);
  for (const skillDir of manifest.skills ?? []) assert.ok(existsSync(path.join(installed, skillDir)), `the manifest names ${skillDir}, which the installed package lacks`);

  globalThis.fetch = (...args) => {
    networkCalls.push(String(args[0]));
    throw new Error("the consumer proof makes no network calls");
  };

  const entry = await import(pathToFileURL(path.join(installed, pkg.openclaw.extensions[0])).href);
  const plugin = entry.default;
  assert.equal(plugin.id, pluginId);
  assert.equal(typeof plugin.register, "function");

  const registrations = [];
  const hooks = [];
  plugin.register({
    pluginConfig: {},
    logger: {},
    registerTool: (factory, options) => registrations.push({ factory, options }),
    on: (name) => hooks.push(name),
  });

  assert.equal(registrations.length, 1);
  const [{ factory, options }] = registrations;
  const tools = factory({});
  for (const tool of tools) assert.equal(typeof tool.execute, "function", `${tool.name} has no execute`);
  assert.deepEqual(sorted(tools.map((tool) => tool.name)), sorted(manifest.contracts.tools));
  assert.deepEqual(sorted(options.names), sorted(manifest.contracts.tools));
  assert.deepEqual(sorted(hooks), ["after_tool_call", "before_prompt_build", "skill_changed"]);
  assert.deepEqual(networkCalls, []);

  process.stdout.write(`installed ${path.basename(packed.filename)} into a fresh folder: ${pkg.name} ${pkg.version}, plugin ${manifest.id}, entry ${pkg.openclaw.extensions[0]}, tools ${sorted(manifest.contracts.tools).join(" ")}, hooks ${sorted(hooks).join(" ")}, no network calls\n`);
} finally {
  globalThis.fetch = realFetch;
  rmSync(work, { recursive: true, force: true });
}

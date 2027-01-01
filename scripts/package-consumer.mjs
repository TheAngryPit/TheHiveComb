import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const pluginFiles = ["assets/icon.png", "package.json", "openclaw.plugin.json", "index.js", "hint.js", "concepts.js", "literal-compositional.js", "literal-portuguese.js", "README.md", "LICENSE", "skills/skill-vault/SKILL.md"];

export function installConsumer(source, work) {
  const consumer = path.join(work, "consumer project");
  mkdirSync(consumer);
  writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ name: "consumer", private: true, version: "0.0.0" }));
  const env = {
    PATH: process.env.PATH,
    HOME: work,
    TMPDIR: work,
    npm_config_cache: path.join(work, "npm-cache"),
    npm_config_update_notifier: "false",
    npm_config_offline: "true",
  };
  const npmCli = /\.[cm]?js$/.test(process.env.npm_execpath ?? "") ? process.env.npm_execpath : undefined;
  const npm = (cwd, ...args) =>
    execFileSync(npmCli ? process.execPath : "npm", npmCli ? [npmCli, ...args] : args, { cwd, env, encoding: "utf8" });
  const pack = (cwd) => JSON.parse(npm(cwd, "pack", "--json", "--ignore-scripts", "--pack-destination", work))[0];
  const packed = pack(source);
  const pkg = JSON.parse(readFileSync(path.join(source, "package.json"), "utf8"));
  const dependencies = Object.keys(pkg.dependencies ?? {}).map((name) => pack(path.join(source, "node_modules", name)));
  const tarballs = [packed, ...dependencies].map(({ filename }) => path.join(work, filename));
  npm(consumer, "install", "--no-audit", "--no-fund", "--ignore-scripts", ...tarballs);
  return { consumer, env, packed };
}

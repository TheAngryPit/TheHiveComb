import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, lstatSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { checkNativePaths } from "./check-native-paths.mjs";

const root = path.resolve(import.meta.dirname, "..");
const linux = process.platform === "linux" && process.arch === "x64";
if (!linux && !(process.platform === "darwin" && ["arm64", "x64"].includes(process.arch))) throw new Error("Unsupported beta build host");
const platform = linux ? "linux" : "macos";
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const json = (file) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
const version = json("package.json").version;
if (json("integrations/openclaw/package.json").version !== version) throw new Error("OpenClaw plugin version mismatch");
if (!/^\d+\.\d+\.\d+-beta\.\d+$/.test(version)) throw new Error("Expected a beta version");
const locked = json("package-lock.json").packages["node_modules/yaml"].version;
if (json("node_modules/yaml/package.json").version !== locked || json("package.json").dependencies.yaml !== locked) throw new Error("Installed yaml does not match the lockfile");
const scratch = process.env.COMB_BUILD_DIR || path.join(root, ".scratch");
mkdirSync(scratch, { recursive: true });
const output = mkdtempSync(path.join(scratch, platform + "-beta-"));
const stage = path.join(output, "stage", "thehivecomb");
mkdirSync(stage, { recursive: true });
function copy(relative) {
  const source = path.join(root, relative);
  const stat = lstatSync(source);
  if (stat.isSymbolicLink()) throw new Error(`Symlink not allowed: ${relative}`);
  if (stat.isDirectory()) {
    mkdirSync(path.join(stage, relative), { recursive: true });
    for (const entry of readdirSync(source).sort()) copy(path.join(relative, entry));
  } else if (stat.isFile()) {
    mkdirSync(path.dirname(path.join(stage, relative)), { recursive: true });
    copyFileSync(source, path.join(stage, relative));
  } else throw new Error(`Unexpected file: ${relative}`);
}
for (const file of ["LICENSE", "SECURITY.md", "package.json", "scripts/set-typesafe-key.sh", "bin/thehivecomb", "bin/theangry-skills", "integrations/openclaw/package.json", "integrations/openclaw/openclaw.plugin.json", "integrations/openclaw/index.js", "integrations/openclaw/hint.js", "integrations/openclaw/README.md", "integrations/openclaw/skills/skill-vault/SKILL.md", "node_modules/yaml/package.json", "node_modules/yaml/LICENSE", "node_modules/yaml/dist", "node_modules/yaml/util.js"]) copy(file);
writeFileSync(path.join(stage, "README.txt"), `TheHiveComb ${version} for ${linux ? "Linux x86_64" : "macOS"}
Source commit ${revision}
OpenClaw plugin ${version} included. Requires Node.js 26.15.1 or later in the 26.x series.
Hermes users can start with docs/hermes.md. The optional CLI adapter stays off until you enable it.
See docs/upgrade.md for upgrades and rollback.
Start with a sample vault and grant access only to trusted skills.
Your agent may send loaded content to its model provider. Optional Jev hints can send prompt text, conversation excerpts and skill information to TypeSafe.
${linux ? "Linux preview. See docs/linux.md for setup and removal." : "The Developer ID signature on signed builds covers the native hook only."}
Provided without warranty to the extent allowed by law. Mandatory rights remain unchanged.
See LICENSE, node_modules/yaml/LICENSE and SECURITY.md.
https://github.com/TheAngryPit/TheHiveComb#privacy-and-optional-costs
`);
function built(dir) {
  for (const entry of readdirSync(path.join(root, dir)).sort()) {
    const relative = path.join(dir, entry);
    const stat = lstatSync(path.join(root, relative));
    if (stat.isDirectory()) built(relative);
    else if (stat.isFile() && entry.endsWith(".js")) copy(relative);
    else if (stat.isSymbolicLink()) throw new Error(`Symlink not allowed: ${relative}`);
  }
}
for (const file of ["integrations/hermes/__init__.py", "integrations/hermes/plugin.yaml", "docs/hermes.md", "docs/rosetta.md", "docs/upgrade.md"]) copy(file);
if (linux) copy("docs/linux.md");
built("dist/src");
for (const name of ["comb_engine.wasm", `comb-hook-${process.platform}-${process.arch}`]) {
  const relative = `dist/src/native/${name}`;
  copy(relative);
  checkNativePaths(path.join(stage, relative));
}
const seen = new Set();
for (const [crate, target] of [["hook", linux ? "x86_64-unknown-linux-gnu" : process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin"], ["engine", "wasm32-unknown-unknown"]]) {
  const metadata = JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--offline", "--format-version", "1", "--filter-platform", target], { cwd: path.join(root, "rust", crate), encoding: "utf8" }));
  for (const pkg of metadata.packages) {
    if (!pkg.source || seen.has(pkg.id)) continue;
    seen.add(pkg.id);
    const dir = path.dirname(pkg.manifest_path);
    const files = readdirSync(dir).filter((name) => /^(license|licence|copying|notice|copyright)/i.test(name) && lstatSync(path.join(dir, name)).isFile());
    if (pkg.license_file && !files.includes(pkg.license_file)) files.push(pkg.license_file);
    if (!files.length) throw new Error(`Missing license notice for ${pkg.name}@${pkg.version}`);
    const dest = path.join(stage, "third-party", `${pkg.name}-${pkg.version}`);
    mkdirSync(dest, { recursive: true });
    for (const name of files) {
      if (path.basename(name) !== name || !lstatSync(path.join(dir, name)).isFile()) throw new Error(`Invalid license file for ${pkg.name}`);
      copyFileSync(path.join(dir, name), path.join(dest, name));
    }
  }
}
const identity = !linux && process.env.COMB_SIGN_IDENTITY;
if (identity) {
  if (!/^[0-9a-f]{40}$/i.test(identity)) throw new Error("Expected a signing identity fingerprint");
  const hook = path.join(stage, "dist/src/native", `comb-hook-${process.platform}-${process.arch}`);
  execFileSync("codesign", ["--force", "--sign", identity, "--timestamp", "--options", "runtime", hook], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--strict", "--verbose=2", "-R=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists", hook], { stdio: "inherit" });
  execFileSync("ditto", ["-c", "-k", "--keepParent", stage, path.join(output, "notarize.zip")]);
}
const filename = `thehivecomb-${version}-${process.platform}-${process.arch}.tar.gz`;
const archive = path.join(output, filename);
execFileSync("tar", linux ? [
  "--sort=name", "--format=ustar", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner",
  "-czf", archive, "-C", path.dirname(stage), "thehivecomb",
] : ["--format", "ustar", "--no-xattrs", "--no-acls", "--no-fflags", "--uid", "0", "--gid", "0", "--uname", "root", "--gname", "wheel", "-czf", archive, "-C", path.dirname(stage), "thehivecomb"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
const digest = createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(`${archive}.sha256`, `${digest}  ${filename}\n`);
if (linux) {
  console.log(archive);
  process.exit(0);
}
const url = pathToFileURL(archive).href;
writeFileSync(path.join(output, "thehivecomb.rb"), `class Thehivecomb < Formula
  desc "Local skill vault gateway"
  homepage "https://github.com/TheAngryPit/TheHiveComb"
  url ${JSON.stringify(url)}
  version "${version}"
  sha256 "${digest}"
  license "MIT"

  depends_on arch: :${process.arch === "arm64" ? "arm64" : "x86_64"}
  depends_on :macos
  depends_on "node@26"

  def install
    libexec.install Dir["*"]
    (bin/"thehivecomb").write <<~EOS
      #!/bin/sh
      export PATH="#{formula_opt_bin("node@26")}:$PATH"
      exec node "#{opt_libexec}/dist/src/cli.js" "$@"
    EOS
    chmod 0755, bin/"thehivecomb"
    bin.install_symlink "thehivecomb" => "theangry-skills"
  end

  test do
    assert_match "thehivecomb", shell_output("#{bin}/thehivecomb --help")
  end
end
`);
console.log(`${identity ? "Signed hook" : "Unsigned"} local beta candidate: ${output}\n${filename}\nSHA256 ${digest}`);

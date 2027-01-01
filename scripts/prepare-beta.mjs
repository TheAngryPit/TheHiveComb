import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, lstatSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { checkNativePaths } from "./check-native-paths.mjs";

const root = path.resolve(import.meta.dirname, "..");
const target = process.env.COMB_TARGET || `${process.platform}-${process.arch}`;
if (!["linux-x64", "darwin-arm64", "darwin-x64"].includes(target)) throw new Error("Unsupported beta target");
const [targetPlatform] = target.split("-");
const linux = targetPlatform === "linux";
const reuse = process.env.COMB_REUSE_BETA7;
if (target !== `${process.platform}-${process.arch}` && !reuse) throw new Error("Cross-target packaging requires verified beta.7 reuse");
const platform = linux ? "linux" : "macos";
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=normal"], { cwd: root, encoding: "utf8" }).trim().length > 0;
const json = (file) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
const version = json("package.json").version;
if (json("integrations/openclaw/package.json").version !== version) throw new Error("OpenClaw plugin version mismatch");
if (!/^\d+\.\d+\.\d+-beta\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?$/.test(version)) throw new Error("Expected a beta version");
const locked = json("package-lock.json").packages["node_modules/yaml"].version;
if (json("node_modules/yaml/package.json").version !== locked || json("package.json").dependencies.yaml !== locked) throw new Error("Installed yaml does not match the lockfile");
const scratch = process.env.COMB_BUILD_DIR || path.join(root, ".scratch");
mkdirSync(scratch, { recursive: true });
const output = mkdtempSync(path.join(scratch, platform + "-beta-"));
const stage = path.join(output, "stage", "thehivecomb");
mkdirSync(stage, { recursive: true });
function copy(relative, sourceRoot = root) {
  const source = path.join(sourceRoot, relative);
  const stat = lstatSync(source);
  if (stat.isSymbolicLink()) throw new Error(`Symlink not allowed: ${relative}`);
  if (stat.isDirectory()) {
    mkdirSync(path.join(stage, relative), { recursive: true });
    for (const entry of readdirSync(source).sort()) copy(path.join(relative, entry), sourceRoot);
  } else if (stat.isFile()) {
    mkdirSync(path.dirname(path.join(stage, relative)), { recursive: true });
    copyFileSync(source, path.join(stage, relative));
  } else throw new Error(`Unexpected file: ${relative}`);
}
for (const file of ["LICENSE", "SECURITY.md", "package.json", "scripts/set-typesafe-key.sh", "bin/thehivecomb", "bin/theangry-skills", "integrations/openclaw/package.json", "integrations/openclaw/openclaw.plugin.json", "integrations/openclaw/index.js", "integrations/openclaw/hint.js", "integrations/openclaw/concepts.js", "integrations/openclaw/literal-compositional.js", "integrations/openclaw/literal-portuguese.js", "integrations/openclaw/README.md", "integrations/openclaw/LICENSE", "integrations/openclaw/skills/skill-vault/SKILL.md", "node_modules/yaml/package.json", "node_modules/yaml/LICENSE", "node_modules/yaml/dist", "node_modules/yaml/util.js"]) copy(file);
writeFileSync(path.join(stage, "README.txt"), `TheHiveComb ${version} for ${linux ? "Linux x86_64" : "macOS"}
Source base commit ${revision}${dirty ? " (working tree contains uncommitted changes)" : ""}
OpenClaw plugin ${version} included. Requires Node.js 26.15.1 or later in the 26.x series.
Pi users can start with integrations/pi/README.md. For Pi Roam per-session vaults and optional pre-roll, see integrations/pi/roam/README.md.
Hermes users can start with docs/hermes.md. The optional CLI adapter stays off until you enable it.
Run thehivecomb onboard to inventory existing skills. See docs/onboarding.md for sharing.
See docs/upgrade.md for upgrades and rollback.
Start with a sample vault and grant access only to trusted skills.
Your agent may send loaded content to its model provider. Optional Jev hints can send prompt text, conversation excerpts and skill information to TypeSafe.
${linux ? "Linux preview. See docs/linux.md for setup and removal." : "On signed Blood builds, Developer ID covers the native hook, gateway executable and bundled dylibs. Verify the archive separately."}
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
const bloodRuntime = process.env.COMB_BLOOD_RUNTIME;
if (bloodRuntime) {
  const sourceRoot = realpathSync(bloodRuntime);
  const checkout = realpathSync(root);
  if (sourceRoot === checkout || sourceRoot.startsWith(checkout + path.sep)) throw new Error("COMB_BLOOD_RUNTIME must be outside the checkout");
  const binary = lstatSync(path.join(sourceRoot, "bin/comb-gateway"));
  if (!binary.isFile() || !(binary.mode & 0o111)) throw new Error("Blood gateway must be an executable file");
  for (const dir of ["lib", "notices"]) {
    if (!lstatSync(path.join(sourceRoot, dir)).isDirectory() || !readdirSync(path.join(sourceRoot, dir)).length) throw new Error(`Blood runtime requires a nonempty ${dir} directory`);
  }
  for (const relative of ["bin/comb-gateway", "lib", "notices", ...(linux ? ["libexec"] : [])]) copy(relative, sourceRoot);
}
for (const file of ["integrations/pi/README.md", "integrations/pi/connect.mjs", "integrations/pi/preload.mjs", "integrations/pi/roam-stdio.mjs", "integrations/pi/roam-grant.mjs", "integrations/pi/roam-vault.mjs", "integrations/pi/roam/binding.mjs", "integrations/pi/roam/binding.d.mts", "integrations/pi/roam/tools.mjs", "integrations/pi/roam/tools.d.mts", "integrations/pi/roam/README.md", "integrations/pi/roam/worker.ts", "integrations/pi/roam/plugin.ts", "integrations/pi/roam/plugin.json", "integrations/pi/roam/hook.mjs", "integrations/pi/roam/hook.d.mts", "integrations/pi/roam/gateway.mjs", "integrations/pi/roam/package.json", "integrations/pi/roam/tsconfig.json", "docs/releases/beta.9.2.md", "docs/releases/beta.9.3.md", "docs/releases/beta.9.4.md", "docs/managed-updates.md"]) copy(file);
for (const file of ["integrations/hermes/__init__.py", "integrations/hermes/plugin.yaml", "docs/hermes.md", "docs/rosetta.md", "docs/upgrade.md", "docs/blood.md"]) copy(file);
for (const suite of ["v1", "v2"]) copy(`bench/suite/${suite}`);
for (const guide of ["onboarding", "install", "install-agent", "clawhub", "large-preload", "linux"]) copy(`docs/${guide}.md`);
built("dist/src");
execFileSync(process.execPath, [path.join(root, "scripts/check-beta-bench.mjs"), stage], { stdio: "inherit" });
if (reuse) {
  if (!["darwin-arm64", "linux-x64"].includes(target)) throw new Error("No pinned beta.7 artifacts for this target");
  if (execFileSync("git", ["status", "--porcelain", "--untracked-files=all", "--", "rust"], { cwd: root, encoding: "utf8" }).trim() || execFileSync("git", ["diff", "v0.1.0-beta.7", "--", "rust"], { cwd: root, encoding: "utf8" }).trim()) throw new Error("Rust tree differs from beta.7");
  const hashes = { "comb_engine.wasm": "e54a4f0b76d11c6aa34b2797a6718505321719248a21bcfba27f4404c76c672a", "comb-hook-darwin-arm64": "c99238aef7df07250ce6785609c12ed9b51bdd835dc12b3554373845a8477dfe", "comb-hook-linux-x64": "36ef4d2fa47c74bec6c24cdb19345ef6d473213ec3b590e12be33d3a0dfb2b1a" };
  for (const name of ["comb_engine.wasm", `comb-hook-${target}`]) {
    const file = path.join(reuse, "dist/src/native", name);
    if (createHash("sha256").update(readFileSync(file)).digest("hex") !== hashes[name]) throw new Error(`Unexpected beta.7 artifact: ${name}`);
  }
  copy("third-party", reuse);
}
for (const name of ["comb_engine.wasm", `comb-hook-${target}`]) {
  const relative = `dist/src/native/${name}`;
  copy(relative, reuse || root);
  checkNativePaths(path.join(stage, relative));
}
const seen = new Set();
if (!reuse) for (const [crate, target] of [["hook", linux ? "x86_64-unknown-linux-gnu" : process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin"], ["engine", "wasm32-unknown-unknown"]]) {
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
  const hook = path.join(stage, "dist/src/native", `comb-hook-${target}`);
  const targets = reuse ? [] : [hook];
  if (bloodRuntime) targets.push(...readdirSync(path.join(stage, "lib")).map(name => path.join(stage, "lib", name)), path.join(stage, "bin/comb-gateway"));
  for (const file of targets) {
    execFileSync("codesign", ["--force", "--sign", identity, "--timestamp", "--options", "runtime", file], { stdio: "inherit" });
    execFileSync("codesign", ["--verify", "--strict", "-R=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists", file], { stdio: "inherit" });
  }
  execFileSync("codesign", ["--verify", "--strict", "--verbose=2", "-R=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists", hook], { stdio: "inherit" });
  execFileSync("ditto", ["-c", "-k", "--norsrc", "--noextattr", "--keepParent", stage, path.join(output, "notarize.zip")]);
}
const filename = `thehivecomb-${version}-${target}.tar.gz`;
const archive = path.join(output, filename);
execFileSync("tar", process.platform === "linux" ? [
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
  version "${version}"
  license "MIT"

  on_macos do
    on_arm do
      url ${JSON.stringify(url)}
      sha256 "${digest}"
    end
  end

  on_linux do
    on_intel do
      url "REPLACE_WITH_VERIFIED_LINUX_ARCHIVE_URL"
      sha256 "REPLACE_WITH_VERIFIED_LINUX_SHA256"
    end
  end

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

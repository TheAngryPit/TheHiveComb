import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, lstatSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
if (process.platform !== "darwin" || !["arm64", "x64"].includes(process.arch)) throw new Error("A supported macOS host is required");
const json = (file) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
const version = json("integrations/openclaw/package.json").version;
if (!/^\d+\.\d+\.\d+-beta\.\d+$/.test(version)) throw new Error("Expected a beta version");
const locked = json("package-lock.json").packages["node_modules/yaml"].version;
if (json("node_modules/yaml/package.json").version !== locked || json("package.json").dependencies.yaml !== locked) throw new Error("Installed yaml does not match the lockfile");
const scratch = path.join(root, ".scratch");
mkdirSync(scratch, { recursive: true });
const output = mkdtempSync(path.join(scratch, "macos-beta-"));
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
for (const file of ["LICENSE", "package.json", "scripts/set-typesafe-key.sh", "bin/thehivecomb", "bin/theangry-skills", "integrations/openclaw/package.json", "integrations/openclaw/openclaw.plugin.json", "integrations/openclaw/index.js", "integrations/openclaw/hint.js", "integrations/openclaw/README.md", "integrations/openclaw/skills/skill-vault/SKILL.md", "node_modules/yaml/package.json", "node_modules/yaml/LICENSE", "node_modules/yaml/dist", "node_modules/yaml/util.js"]) copy(file);
function built(dir) {
  for (const entry of readdirSync(path.join(root, dir)).sort()) {
    const relative = path.join(dir, entry);
    const stat = lstatSync(path.join(root, relative));
    if (stat.isDirectory()) built(relative);
    else if (stat.isFile() && entry.endsWith(".js")) copy(relative);
    else if (stat.isSymbolicLink()) throw new Error(`Symlink not allowed: ${relative}`);
  }
}
built("dist/src");
copy("dist/src/native/comb_engine.wasm");
copy(`dist/src/native/comb-hook-darwin-${process.arch}`);
const filename = `thehivecomb-${version}-darwin-${process.arch}.tar.gz`;
const archive = path.join(output, filename);
execFileSync("tar", ["-czf", archive, "-C", path.dirname(stage), "thehivecomb"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
const digest = createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(`${archive}.sha256`, `${digest}  ${filename}\n`);
const url = pathToFileURL(archive).href;
writeFileSync(path.join(output, "thehivecomb.rb"), `# Local unsigned beta candidate; replace URL after authorized publication.\nclass Thehivecomb < Formula\n  desc "Local skill vault gateway"\n  homepage "https://github.com/TheAngryPit/TheHiveComb"\n  url ${JSON.stringify(url)}\n  sha256 "${digest}"\n  version "${version}"\n  license "MIT"\n  depends_on :macos\n  depends_on "node@26"\n  depends_on arch: :${process.arch === "arm64" ? "arm64" : "x86_64"}\n\n  def install\n    libexec.install Dir["*"]\n    (bin/"thehivecomb").write_env_script libexec/"bin/thehivecomb", PATH: "#{Formula["node@26"].opt_bin}:$PATH"\n    bin.install_symlink "thehivecomb" => "theangry-skills"\n  end\n\n  test do\n    assert_match "thehivecomb", shell_output("#{bin}/thehivecomb --help")\n  end\nend\n`);
console.log(`Unsigned local beta candidate: ${output}\n${filename}\nSHA256 ${digest}`);

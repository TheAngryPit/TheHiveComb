import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, chmodSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const dest = path.join(root, "dist/src/native");
mkdirSync(dest, {recursive:true});
function build(name, target, binary, filename) {
  const cwd = path.join(root, "rust", name);
  const out = path.join(cwd, "target");
  const env = { ...process.env };
  if (["darwin", "linux"].includes(process.platform)) {
    const prefixes = [root, env.CARGO_HOME || path.join(env.HOME, ".cargo"), env.HOME];
    const flags = prefixes.filter(Boolean).map((prefix, index) => `--remap-path-prefix=${prefix}=/build/path${index}`);
    env.CARGO_ENCODED_RUSTFLAGS = [env.CARGO_ENCODED_RUSTFLAGS || (env.RUSTFLAGS || "").trim().split(/\s+/).filter(Boolean).join("\x1f"), ...flags].filter(Boolean).join("\x1f");
    delete env.RUSTFLAGS;
  }
  execFileSync("cargo", ["build", "--release", "--locked", "--target-dir", out, ...(target ? ["--target", target] : [])], { cwd, env, stdio: "inherit" });
  const file = path.join(dest, filename);
  copyFileSync(path.join(out, target, "release", binary), file);
  chmodSync(file, target ? 0o644 : 0o755);
}
build("engine", "wasm32-unknown-unknown", "comb_engine.wasm", "comb_engine.wasm");
if (process.argv[2] !== "engine" && ["darwin","linux"].includes(process.platform)) {
  build("hook", "", "comb-hook", `comb-hook-${process.platform}-${process.arch}`);
}

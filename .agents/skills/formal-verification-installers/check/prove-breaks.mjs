import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const checkRelative = path.relative(repo, here);
const breaks = JSON.parse(fs.readFileSync(path.join(here, "breaks.json"), "utf8"));
const only = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const skipFull = process.argv.includes("--quick");
const shards = process.argv.find((arg) => arg.startsWith("--shards="))?.slice("--shards=".length);
if (shards !== undefined && !/^([1-9]|1[0-2])$/.test(shards)) {
  process.stderr.write("Use --shards=1 through --shards=12.\n");
  process.exit(2);
}

const copy = (from, to) => fs.cpSync(path.join(repo, from), path.join(to, from), { recursive: true });

function prove(entry) {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prove-break-")));
  try {
    for (const item of ["src", "tests", "package.json", "tsconfig.json", checkRelative]) copy(item, scratch);
    fs.symlinkSync(path.join(repo, "node_modules"), path.join(scratch, "node_modules"));
    for (const edit of entry.edits) {
      const file = path.join(scratch, edit.file);
      const text = fs.readFileSync(file, "utf8");
      const count = text.split(edit.find).length - 1;
      if (count !== 1) return { ok: false, why: `the edit to ${edit.file} matched ${count} times, not once (the code moved: update breaks.json)` };
      fs.writeFileSync(file, text.replace(edit.find, () => edit.replace));
    }
    const built = spawnSync("npm", ["run", "build", "--silent"], { cwd: scratch, encoding: "utf8" });
    if (built.status !== 0) return { ok: false, why: `the broken variant does not compile:\n${built.stdout}${built.stderr}` };
    const args = [path.join(scratch, checkRelative, "run.mjs"), "--host", entry.host, "--no-build", "--brief"];
    if (entry.level === "quick") args.push("--quick");
    if (shards) args.push("--shards", shards);
    const ran = spawnSync(process.execPath, args, { cwd: scratch, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const fresh = ran.stdout.split("\n").filter((line) => /^\s+\[\d+\]/.test(line));
    const hit = fresh.find((line) => new RegExp(entry.expect).test(line));
    return ran.status === 1 && hit ? { ok: true, why: `exit ${ran.status}: ${hit.trim().slice(0, 220)}` } : { ok: false, why: `expected exit 1 and a new violation matching /${entry.expect}/, got exit ${ran.status}:\n${ran.stdout.slice(0, 1500)}${ran.stderr.slice(0, 500)}` };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

const selected = breaks.filter((entry) => (only.length === 0 || only.includes(entry.id)) && !(skipFull && entry.level === "full"));
if (selected.length === 0 || only.some((id) => !selected.some((entry) => entry.id === id))) {
  process.stderr.write("No runnable negative control matches every requested case.\n");
  process.exit(2);
}

let failed = 0;
for (const entry of selected) {
  const started = Date.now();
  const result = prove(entry);
  if (!result.ok) failed += 1;
  process.stdout.write(`${result.ok ? "CAUGHT " : "MISSED "} ${entry.id} [${entry.property}, ${entry.host}, ${entry.level}] ${((Date.now() - started) / 1000).toFixed(0)}s\n    ${entry.what}\n    ${result.why}\n`);
}
process.stdout.write(failed === 0 ? `RESULT: caught ${selected.length}/${selected.length} selected breaks\n` : `RESULT: ${failed}/${selected.length} selected breaks were not caught\n`);
process.exit(failed === 0 ? 0 : 1);

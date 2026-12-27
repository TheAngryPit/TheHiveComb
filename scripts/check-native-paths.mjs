import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export function checkNativePaths(file) {
  const bytes = readFileSync(file);
  const forbidden = ["/build/path2/", "/Users/", "/home/", "/Volumes/", "/private/var/folders/"];
  for (const dir of [os.homedir(), process.env.CARGO_HOME, path.resolve(import.meta.dirname, "..")]) {
    if (dir && path.isAbsolute(dir) && dir !== path.parse(dir).root) forbidden.push(path.resolve(dir) + path.sep);
  }
  if (forbidden.some(prefix => bytes.includes(prefix))) {
    throw new Error(`Local build path in ${path.basename(file)}. Rebuild the native artifacts before packaging.`);
  }
}

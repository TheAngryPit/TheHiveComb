import fs from "node:fs";
import path from "node:path";
import { exists, hostNames, ownerOnly, repoRoot } from "./core.mjs";

const fixtureDir = path.join(repoRoot, "dist/tests/fixtures");
const sources = {
  claude: ["fake-claude.js", "fakeClaudeSource"],
  codex: ["fake-codex.js", "fakeCodexSource"],
  openclaw: ["fake-openclaw.js", "fakeOpenclawSource"],
  hermes: ["fake-hermes.js", "fakeHermesSource"],
};

export const refusingLaunchctl = `#!/bin/sh
if [ "$1" = print ]; then exit 113; fi
if [ "$1" = bootstrap ]; then
  printf 'Bootstrap failed: 5: Input/output error\\n' >&2
  exit 5
fi
exit 2
`;

export const fixturesBuilt = () => hostNames.every((host) => exists(path.join(fixtureDir, sources[host][0])));

export async function writeStandins(binDir) {
  fs.mkdirSync(binDir, { recursive: true, mode: ownerOnly });
  const written = {};
  for (const host of hostNames) {
    const [file, exportName] = sources[host];
    const module = await import(path.join(fixtureDir, file));
    const target = path.join(binDir, host);
    fs.writeFileSync(target, module[exportName](process.execPath), { mode: 0o700 });
    written[host] = target;
  }
  const launchctl = path.join(binDir, "launchctl");
  fs.writeFileSync(launchctl, refusingLaunchctl, { mode: 0o700 });
  written.launchctl = launchctl;
  return written;
}

export function hostLayout(state, name) {
  const base = path.join(state.run_dir, name);
  return {
    base,
    claudeConfig: path.join(base, "claude-config"),
    codexHome: path.join(base, "codex-home"),
    openclawState: path.join(base, "openclaw-state"),
    hermesHome: path.join(base, "hermes-home"),
    bin: (host) => path.join(state.bin_dir, host),
  };
}

export const hostFlags = (layout, host) => ({
  claude: ["--claude-bin", layout.bin("claude"), "--claude-config-dir", layout.claudeConfig],
  codex: ["--codex-bin", layout.bin("codex"), "--codex-home", layout.codexHome],
  openclaw: ["--openclaw-bin", layout.bin("openclaw"), "--openclaw-state-dir", layout.openclawState],
  hermes: ["--hermes-bin", layout.bin("hermes"), "--hermes-home", layout.hermesHome],
})[host];

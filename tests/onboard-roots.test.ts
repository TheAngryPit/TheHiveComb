import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { onboardRoots } from "../src/inventory/onboard-roots.js";

const home = path.resolve("/tmp/comb-onboard-home");
const find = (env: NodeJS.ProcessEnv, harness: string, scope = "user", project?: string) =>
  onboardRoots(env, home, project).find((root) => root.harness === harness && root.scope === scope)?.path;

test("lists standard user locations without requiring installed harnesses or a project", () => {
  const roots = onboardRoots({}, home).filter(root => root.scope === "user");
  assert.deepEqual(roots.map((root) => root.harness).sort(), ["claude", "codex", "hermes", "openclaw", "pi", "pi-roam", "shared"]);
  assert.equal(find({}, "codex"), path.join(home, ".codex/skills"));
  assert.equal(find({}, "claude"), path.join(home, ".claude/skills"));
  assert.equal(find({}, "hermes"), path.join(home, ".hermes/skills"));
  assert.equal(find({}, "pi-roam"), path.join(home, ".config/pi/skills"));
  assert.equal(find({}, "pi"), path.join(home, ".pi/agent/skills"));
  assert.equal(find({}, "openclaw"), path.join(home, ".openclaw/skills"));
  assert.equal(find({}, "openclaw", "workspace"), path.join(home, ".openclaw/workspace/skills"));
});

test("uses only the selected profiles and respects explicit directory overrides", () => {
  const env = { CODEX_HOME: "/tmp/codex-dev", CLAUDE_CONFIG_DIR: "/tmp/claude-dev", HERMES_HOME: "/tmp/hermes-dev", PI_CODING_AGENT_DIR: "/tmp/pi-dev", OPENCLAW_PROFILE: "dev" };
  assert.equal(find(env, "codex"), "/tmp/codex-dev/skills");
  assert.equal(find(env, "claude"), "/tmp/claude-dev/skills");
  assert.equal(find(env, "hermes"), "/tmp/hermes-dev/skills");
  assert.equal(find(env, "pi"), "/tmp/pi-dev/skills");
  assert.equal(find(env, "openclaw"), path.join(home, ".openclaw-dev/skills"));
  assert.equal(find({ ...env, OPENCLAW_STATE_DIR: "~/claw-work" }, "openclaw"), path.join(home, "claw-work/skills"));
  assert.equal(find({ OPENCLAW_PROFILE: "DEFAULT" }, "openclaw"), path.join(home, ".openclaw/skills"));
  assert.equal(find({ OPENCLAW_PROFILE: "../other" }, "openclaw"), undefined);
  assert.equal(find({ OPENCLAW_PROFILE: "-dev" }, "openclaw"), undefined);
  assert.equal(find({ OPENCLAW_PROFILE: "a".repeat(65) }, "openclaw"), undefined);
  assert.equal(find({ OPENCLAW_PROFILE: "../other", OPENCLAW_STATE_DIR: "/tmp/explicit" }, "openclaw"), "/tmp/explicit/skills");
});

test("includes project roots only when a project is explicitly selected", () => {
  const project = path.resolve("/tmp/comb-project");
  const roots = onboardRoots({}, home, project).filter((root) => root.scope === "project");
  assert.deepEqual(roots.map((root) => [root.harness, root.path]), [
    ["shared", path.join(project, ".agents/skills")],
    ["claude", path.join(project, ".claude/skills")],
    ["pi", path.join(project, ".pi/skills")],
    ["openclaw", path.join(project, "skills")]
  ]);
});

test("OpenClaw workspace follows the selected state unless explicitly overridden", () => {
  const env = { OPENCLAW_PROFILE: "dev" };
  assert.equal(find(env, "openclaw", "workspace"), path.join(home, ".openclaw-dev/workspace/skills"));
  assert.equal(find({ ...env, OPENCLAW_STATE_DIR: "~/test" }, "openclaw", "workspace"), path.join(home, "test/workspace/skills"));
  assert.equal(find({ ...env, OPENCLAW_WORKSPACE_DIR: "~/custom" }, "openclaw", "workspace"), path.resolve("~/custom/skills"));
});

test("OpenClaw uses its effective home and overrides without affecting other harnesses", () => {
  const env = { OPENCLAW_HOME: "~/claw-home", OPENCLAW_PROFILE: "dev" };
  assert.equal(find(env, "openclaw"), path.join(home, "claw-home/.openclaw-dev/skills"));
  assert.equal(find(env, "openclaw", "workspace"), path.join(home, "claw-home/.openclaw-dev/workspace/skills"));
  assert.equal(find(env, "claude"), path.join(home, ".claude/skills"));
  assert.equal(find({ ...env, OPENCLAW_STATE_DIR: "~/state" }, "openclaw"), path.join(home, "claw-home/state/skills"));
  assert.equal(find({ ...env, OPENCLAW_STATE_DIR: "/tmp/state", OPENCLAW_WORKSPACE_DIR: "/tmp/work" }, "openclaw", "workspace"), "/tmp/work/skills");
  assert.equal(find({ OPENCLAW_HOME: "null" }, "openclaw"), path.join(home, ".openclaw/skills"));
});

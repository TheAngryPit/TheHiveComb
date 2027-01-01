import path from "node:path";

export type Source = { harness: string; scope: string; path: string };

/** Candidate locations only. A path does not imply a native skill is enabled or accessible. */
export function onboardRoots(env: NodeJS.ProcessEnv, home: string, project?: string): Source[] {
  const userHome = path.resolve(home);
  const fromEnv = (name: string, fallback: string): string => {
    const value = env[name]?.trim();
    if (!value) return fallback;
    if (value === "~") return userHome;
    if (value.startsWith("~/") || value.startsWith("~\\")) return path.resolve(userHome, value.slice(2));
    return path.resolve(value);
  };
  const profile = env.OPENCLAW_PROFILE?.trim();
  const validProfile = !profile || profile.toLowerCase() === "default" || /^[a-zA-Z0-9_-]+$/.test(profile);
  const openclawDefault = path.join(userHome, validProfile && profile && profile.toLowerCase() !== "default" ? `.openclaw-${profile}` : ".openclaw");
  const roots: Source[] = [
    { harness: "codex", scope: "user", path: path.join(fromEnv("CODEX_HOME", path.join(userHome, ".codex")), "skills") },
    { harness: "claude", scope: "user", path: path.join(fromEnv("CLAUDE_CONFIG_DIR", path.join(userHome, ".claude")), "skills") },
    { harness: "shared", scope: "user", path: path.join(userHome, ".agents", "skills") },
    { harness: "hermes", scope: "user", path: path.join(fromEnv("HERMES_HOME", path.join(userHome, ".hermes")), "skills") },
    { harness: "pi-roam", scope: "user", path: path.join(userHome, ".config", "pi", "skills") },
    { harness: "pi", scope: "user", path: path.join(fromEnv("PI_CODING_AGENT_DIR", path.join(userHome, ".pi", "agent")), "skills") }
  ];
  if (env.OPENCLAW_STATE_DIR?.trim() || validProfile) {
    const state = fromEnv("OPENCLAW_STATE_DIR", openclawDefault);
    const workspace = fromEnv("OPENCLAW_WORKSPACE_DIR", path.join(state, "workspace"));
    roots.push(
      { harness: "openclaw", scope: "user", path: path.join(state, "skills") },
      { harness: "openclaw", scope: "workspace", path: path.join(workspace, "skills") }
    );
  }
  if (project?.trim()) {
    const cwd = path.resolve(project);
    roots.push(
      { harness: "shared", scope: "project", path: path.join(cwd, ".agents", "skills") },
      { harness: "claude", scope: "project", path: path.join(cwd, ".claude", "skills") },
      { harness: "pi", scope: "project", path: path.join(cwd, ".pi", "skills") },
      { harness: "openclaw", scope: "project", path: path.join(cwd, "skills") }
    );
  }
  return roots;
}

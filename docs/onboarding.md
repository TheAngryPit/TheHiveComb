# Find the skills you already have

Run the preview from your own account, in the environment you use for that profile. You only need the built CLI. No agent executable, gateway, provider key or registration is required. This command is available in this checkout after compilation. The released beta.9.3 predates it.

```sh
./bin/thehivecomb onboard
./bin/thehivecomb onboard --project "$PWD" --vault-root "$HOME/my-vault"
```

The first command checks standard skill folders. Add `--list` for names and paths. The second includes project locations and an existing vault. Neither starts a service, executes skills, reads their instructions, edits permissions or contacts a provider.

| Location | Default | Profile override |
| --- | --- | --- |
| Codex | `~/.codex/skills` | `CODEX_HOME` |
| Claude Code | `~/.claude/skills` | `CLAUDE_CONFIG_DIR` |
| OpenClaw | `~/.openclaw/skills` and `~/.openclaw/workspace/skills` | `OPENCLAW_PROFILE`, `OPENCLAW_STATE_DIR`, `OPENCLAW_WORKSPACE_DIR` |
| Hermes | `~/.hermes/skills` | `HERMES_HOME` |
| Pi and Pi Roam | `~/.pi/agent/skills` | `PI_CODING_AGENT_DIR` |
| Shared | `~/.agents/skills` | Listed separately, never assigned to every host |

For example, `OPENCLAW_PROFILE=dev ./bin/thehivecomb onboard` checks the dev state and workspace instead of the default OpenClaw folders. Other hosts still use their selected profiles. For a workspace configured in a settings file, use `--root` with its actual skills directory. The project option checks `.agents/skills`, `.claude/skills`, `.pi/skills` and `skills` directly under the selected folder.

## Dev builds and nonstandard folders

Pass the actual skills directories to check only those locations. The labels are yours. Use one invocation per access boundary. A label never selects a runtime or grants access.

```sh
./bin/thehivecomb onboard --root "dev=$HOME/lab/skills" --root "personal=$HOME/.agents/skills" --json
```

Keep the report local. It contains paths and folder names. In JSON, check `incomplete`, `warnings` and each root's `status` before relying on an empty list. Missing default folders are normal. A missing explicit root needs checking.

## Decide what to share

- **Already native** — leave the skill in place. Check it from the agent's own session. The report lists folders containing a regular `SKILL.md`. A directory name can differ from the command name. Presence alone says nothing about whether a plugin is enabled or an agent may use it.
- **Several paths to one directory** — the report shows one entry with each observed path. For a link to a skill outside the scan, only the marker is checked. Linked collections are not traversed. Include a trusted collection as a separate root to compare it. Links to the marker file are skipped.
- **Two folders with the same name** — both stay visible, even with identical instructions. They may have different owners, versions or permissions.
- **Want to share an existing folder** — only if the entire folder is appropriate for the intended agent, [select it as a vault](install.md#4-choose-a-vault). A gateway grant is separate from native permissions. Never point it at a mixed private and shared library. For [Pi Roam](../integrations/pi/roam/README.md), choose the session grant separately.

The preview is a filesystem snapshot. It does not evaluate host configuration, plugin caches, disabled commands or session grants. It skips hidden subdirectories and dependencies, stops at each skill, and limits nesting and entries. Repeat after changing profiles or links.

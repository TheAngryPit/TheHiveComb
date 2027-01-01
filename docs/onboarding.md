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
| Pi Roam | `~/.config/pi/skills` | Use the device home and check shared roots separately |
| Pi | `~/.pi/agent/skills` | `PI_CODING_AGENT_DIR` |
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

## Check one agent or project

Run the native checks in the profile that owns the session. Use `--bin /path/to/executable` for a dev build of either host. Native programs can initialize their own state, including Codex system skills. Use trusted binaries and projects.

```sh
thehivecomb onboard --native openclaw --agent aegis
thehivecomb onboard --native codex --project "$PWD"
thehivecomb onboard --native pi --evidence commands.json
```

OpenClaw reports model eligibility for that agent. Codex reports enabled and disabled entries from the project's app-server catalog. A listed command can still require permission. None of these checks runs the procedure.

For the other hosts, supply a single local JSON object from the intended session with `--evidence` (up to 2 MiB). These are diagnostic inputs, not grants. Keep exports private and exclude transcripts.

| Host | Expected input |
| --- | --- |
| pi | Successful RPC `get_commands` response. Only skill commands count. |
| pi-roam | Snapshot with the native `looked` result from skill discovery and `switches` for user and project skills. An integration must supply both. The first enabled occurrence wins. A manual command may be absent from the model prompt. |
| hermes | Successful `skills_list` response with count and skills. |
| claude | Initialization `control_response` from the stream protocol. Non-builtin commands may include other commands and denied skills. |

Pi Roam also checks project `.pi/skills` and shared `.agents/skills` up to the Git root. Use explicit roots for ancestors. The local scan cannot see another device's session switches.

## Share from an existing vault

```sh
thehivecomb onboard --access
thehivecomb onboard --access --harness-id "$ID" --history-agent aegis
thehivecomb onboard --share --harness-id "$ID"
```

Choose the registration ID from the first command. Pass `--gateway-dir` to each command for a separate gateway. The second reads vault metadata and retained load counts. Omit `--history-agent` to include all agents, even unidentified ones. The filter uses the reported agent ID and affects history only. Counts follow folders across revisions. A previous load cannot establish current authorization or successful execution.

**Everyone using this registration is affected.** For independent sharing, choose a separate registration first. With unrestricted access the guide keeps only the folders you select, excluding new folders by default. With a restricted scope it adds your choices and preserves existing folders and categories. Review the preview and type the exact registration ID to save. Press Enter to cancel. Reopen the guide if the registration, scope or vault changed.

The guide never copies a native skill or grants a session permission. Check a fresh request in the intended session after saving. Native filters and session grants can still narrow access.

## Give OpenClaw agents different selections

Use this when a trusted OpenClaw installation sends the agent ID on each call. Check the ID in `openclaw agents list --json`. Use a separate registration for callers that hold their own token or need independent authorization. The ID comes from the client. Anyone holding the shared token can claim another ID.

**The first selection enables a closed list for the entire registration.** Plan for other agents to lose Comb access until you select their folders too. Try it on a separate dev registration first. Update the gateway and plugin together before configuring this feature. Older gateways cannot interpret the new scope.

```sh
thehivecomb onboard --access --harness-id "$ID"
thehivecomb onboard --share --harness-id "$ID" --agent aegis
thehivecomb onboard --share --harness-id "$ID" --agent scout
thehivecomb onboard --access --harness-id "$ID" --agent aegis
```

- Enter all folder numbers to keep for that agent, separated by commas. Confirm the preview with the registration ID. Enter alone cancels. Use `none` to revoke an agent's entire selection.
- Matching uses the exact folder. The registration's original folder and category limits still apply, followed by the host's own filters. Future revisions in a selected folder remain selected. New folders require a choice.
- An absent or unknown agent ID gets no Comb skills. Already delivered instructions can remain in conversation history. Use a fresh session to check a revocation. Independently installed native copies remain under the host's control.
- The other bundled adapters do not consistently send a verified agent ID. Continue to use separate registrations there.

To leave individual mode, run `thehivecomb onboard --share --harness-id "$ID" --restore-registration`. This discards individual selections and restores the original rules for everyone, including unidentified clients. Review the preview before confirming. To change the parent rules without opening access during the transition, prepare a separate registration first.

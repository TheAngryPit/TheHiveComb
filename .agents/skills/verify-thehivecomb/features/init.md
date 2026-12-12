# Init

A person who has just installed TheHiveComb runs `thehivecomb init` once. It makes a sample vault if they have none, starts the gateway, connects Claude Code and Codex to it, reports (without touching) OpenClaw and Hermes, and proves a skill really loads through the same path an agent uses. On a second run it checks the saved registration and tries a load with the installed token. A broken connection gets recovery instructions instead of a silent reinstall.

## Sub-features

- `init-dry-run` prints the plan with status `preview` and writes nothing: no folder, no gateway, no login agent, no host file.
- An existing connection can be `unverified` in a dry run. Only a live check can return `already_connected`. A missing or changed token fails even in preview.
- `init-sample-vault` creates `sample-vault/` (`meeting-checklist`, `unit-converter`) next to the gateway folder when there is no `--vault-root` and no enrolled harness with a vault.
- `init-gateway` starts the gateway: through a launchd login agent when launchd takes it (mode `autostart`), else detached in the background with `init-gateway.pid` (mode `background`), or reports `already_running`.
- `init-connect` installs the router into Claude Code and Codex (`--hosts claude,codex`, `claude`, `codex` or `none`) and reports `connected`, `already_connected`, `not_found` or `failed` with a `next` command.
- `init-report-only` finds OpenClaw and Hermes on PATH and reports `found_not_changed` with the install command to run; it never runs or changes them.
- `init-check` enrolls a temporary `init-check` harness, searches, loads, and revokes it. `check.loaded` names the skill.
- `init-vault-switch` refuses to move a host that already reads another vault (`connected_to_another_vault`) and prints the uninstall-then-init command.
- `init-errors` answers `vault_root_not_found` for a missing `--vault-root` without starting anything, and `no_host_connected` when no host was connected.

## How to get to it (user POV)

- The person runs `thehivecomb init` in a terminal, or `thehivecomb init --dry-run` first. Flags: `--json`, `--vault-root <dir>`, `--gateway-dir <dir>`, `--port <n>`, `--hosts claude,codex|none`, `--label`, `--launch-agents-dir`, `--claude-bin`, `--claude-config-dir`, `--codex-bin`, `--codex-home`.
- Then they open a new Claude Code or Codex session and ask it to find and load `meeting-checklist` from TheHiveComb.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0 for a live run (so the stand-ins and the refusing `launchctl` are on PATH).

- **Whole journey.** Run `$C drive init`. Eight steps print `PASS`; evidence is in `evidence/init/`. It builds a throwaway machine under `<run>/init` (own HOME, own gateway dir, a free port) and runs the compiled CLI there.
- **Dry run.** `01-dry-run-writes-nothing.json`: status `preview`, gateway mode `would_start`, Claude `would_connect`, no folder created, the port closed.
- **Fresh machine.** `02-fresh-init.json`: status `ok`, reason `ready`, vault `created: true`, gateway mode `background` (the stand-in `launchctl` refuses `bootstrap`, so launchd is never used), Claude and Codex `connected`, OpenClaw and Hermes `found_not_changed` with `bin` set to the run's stand-in, and `check.loaded` is `meeting-checklist`.
- **The tokens init installed work.** `03-installed-tokens-load-the-skill.json` reads `installs/claude.token` and `installs/codex.token` and searches and loads `meeting-checklist` through the running gateway with each.
- **Host side effects.** `04-host-side-effects.json`: the router plugin is in the Claude config's `skills/`, Codex's `config.toml` has the `[mcp_servers.theangry-skills]` table, both receipts say `installed`, no receipt holds a token, and no `init-check` harness remains.
- **Second run.** `05-second-run-changes-nothing.json`: plain text says `already running`, `Claude Code already connected`, `Codex already connected`; JSON says `already_running`, `already_connected`, `vault.created` false, and the check still loads the skill.
- **Own vault, no host.** `06-own-vault-without-a-host.json`: `--vault-root <dir> --hosts none` exits 1 with `no_host_connected`, uses that vault, loads `alpha-design`, and makes no sample vault.
- **Missing vault.** `07-missing-vault-starts-nothing.json`: exit 1, `vault_root_not_found`, no gateway started, no gateway folder made.
- **Stops what it started.** `08-stops-what-it-started.json` kills the two background gateways init started (each only after checking the pid) and checks no launchd job or login agent file exists for the run's label.
- **By hand.** To try one flag, run the compiled CLI with the same environment the journey uses: `HOME=<run>/init/home PATH=<run>/bin:$(dirname $(command -v node)):/usr/bin:/bin node dist/src/cli.js init --gateway-dir <run>/init/home/.theangryskills/gateway --port <free port> --label com.thehivecomb.verify.<run> --launch-agents-dir <run>/init/home/Library/LaunchAgents --claude-bin <run>/bin/claude --claude-config-dir <run>/init/home/.claude --codex-bin <run>/bin/codex --codex-home <run>/init/home/.codex --json`. Never run `thehivecomb init` bare from this skill: its defaults are the real account.
- **Proof.** Quote `evidence/init/02-fresh-init.json` and `03-installed-tokens-load-the-skill.json`.

## Gotchas

- The journey proves the background-gateway path, not the launchd path. The local readiness tests use a stand-in for launchctl. The release PR workflow checks real launchd startup and shutdown on disposable Macs. Neither check covers a logout or reboot.
- Claude Code, Codex, OpenClaw and Hermes are the repo's stand-ins. The journey proves what init sends and writes, and that the token it leaves loads a skill from the gateway; it does not prove the real host accepts the config.
- `hosts.openclaw` and `hosts.hermes` appear only when a binary is found on PATH. The stand-ins make them appear; on a machine without them the keys are absent.
- The port must be free. A second init on a port another gateway holds answers `already_running` even if that gateway serves another vault; the check then fails with `port_answers_for_another_gateway` when the token is refused.
- Init gateways started in the background outlive the command by design. `$C cleanup` stops them; if the run was lost, read `init-gateway.pid` under the run's `init/` folders before killing anything.
- `--hosts` accepts only `claude`, `codex`, both separated by a comma, or `none`. OpenClaw and Hermes are installed with `v2 gateway install` (see install-hosts.md).

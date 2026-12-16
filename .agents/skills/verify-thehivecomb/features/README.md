# TheHiveComb verification map

This directory is the maintained source for verifying the user-facing behavior of TheHiveComb. Read this index before driving anything, then use the matching feature file as the recipe. In every file, `$C` is `.agents/skills/verify-thehivecomb/scripts/control.mjs`, run from the repo root.

## Baseline preconditions

- Node 26 with `node:sqlite` and a built `dist/`, tests included (`$C launch` builds when `src/` or `tests/` is newer).
- `$C launch` has started an isolated gateway on a free port over the fixture vault, and `$C doctor` exits 0. Every recipe below starts from that state.
- The fixture vault holds four skills: `verify-landing-typography` (with `refs/guide.md`), `verify-auth-audit`, `verify-release-notes`, `verify-sql-review`. Each body carries a `CANARY-BODY-...` string.
- `<run>/bin` holds stand-ins for `claude`, `codex`, `openclaw` and `hermes` (the repo's own test fixtures) and a `launchctl` that refuses. It is the first PATH entry of every child process.
- The live gateway (`~/.theangryskills`, port 4791), `~/.claude`, `~/.codex`, `~/.openclaw`, the account's launchd and the operator's vault are never used. Never drive an instance this run did not start.

## Driving conventions

- Run scripted journeys with `$C drive <feature>`. Each step prints PASS or FAIL with the failed assertion, and writes its evidence file.
- To reproduce or extend one step by hand, use `$C tool`, `$C rpc` or `$C gw` exactly as the feature file shows. Quoted values and flags are literal.
- Assert on `status`, `reason`, names, counts and `CANARY-` text. Handles are opaque and change per run.
- Features are independent. Each restores what it changed (`scope` is cleared, installs are uninstalled, an edited vault skill is put back, the gateways `init` started are stopped). Hint stats are compared as deltas.
- `init` and `install-hosts` build their own folders under `<run>/init` and `<run>/hosts`. `install-hosts` installs into the run's gateway, so each installed token can be used against a live gateway. `pins-crash-safety` builds its own fixture under `<run>/tmp` and does not use the served gateway. The CLI features (`usage`, `inventory`, `proof`, `handoff`) run `bin/thehivecomb` with `HOME` and `TMPDIR` under the run.
- Do not remove evidence. `$C cleanup` keeps it.

## Proof and skip reporting

- Capture the user action and the resulting state through a second view (usage summary, `scope show`, files on disk, a revoked token refused), not only the reply to the action.
- Every evidence file records the entry point used (the CLI command or MCP method). Quote the feature ID and entry point in a report.
- A path that cannot run is reported with the command tried and the unmet precondition. It is never reported as verified through a different path. The stand-ins prove what TheHiveComb sends and writes, not that the real Claude Code, Codex, OpenClaw or Hermes accepts it.
- Say which build you proved: `$C doctor` prints `branch@sha` and whether `src/` is dirty.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then has exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with control.mjs`, `Gotchas`.

## Features

- [Init](./init.md) covers `thehivecomb init`: the sample vault, the background gateway, connecting Claude Code and Codex, reporting OpenClaw and Hermes, the loading check, the dry run, the second run and the errors.
- [Install on each host](./install-hosts.md) covers `v2 gateway install` and `uninstall` for Claude Code, Codex, OpenClaw and Hermes: preview, apply, receipt, refusal of a second install, and revocation.
- [Vault over MCP](./gateway-vault-mcp.md) covers enrolling a harness, serving the vault, token auth, the transport guards, and MCP search, describe, load, read_resource and catalog, plus the usage count they leave.
- [Hint records and stats](./hint-usage.md) covers hint_record including `skipped`, `hint --action stats`, finished-run replay, shadow ranking and the no-key hint path.
- [Harness scope](./harness-scope.md) covers narrowing one enrolled harness to a subset of the vault.
- [Usage text](./usage.md) covers the usage text and exit codes of a missing or unknown command, a missing `--json`, bad `init` options, `--help` and the `v2` family.
- [Inventory](./inventory.md) covers the bounded snapshot `inventory --json` over the fixture roots and the empty `--no-default-roots` scan.
- [Proof pack](./proof.md) covers the read-only `proof --json` pack and the file `--output` writes.
- [Handoff](./handoff.md) covers the npx handoff seam: forbidden `-y` and `--all`, and the observed install delta from a stand-in command.
- [Pins crash safety](./pins-crash-safety.md) covers `v2 gateway pins --apply` dying at every filesystem change in four scenarios: the harness's own skills are never touched, nothing is left displaced, the ledger matches the folder, and a retry converges.

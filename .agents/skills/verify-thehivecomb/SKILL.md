---
name: verify-thehivecomb
description: Drive the real TheHiveComb product (thehivecomb init, the owner-vault MCP gateway, usage store, hint records, harness scope, install and uninstall for Claude Code, Codex, OpenClaw and Hermes, the inventory, proof and handoff CLIs, and the pins crash-safety journey) against an isolated run and disposable fixtures, and capture proof. Use to verify any change to src/ or integrations/openclaw, or when a claim about product behavior needs evidence. Use a disposable box with a fixture vault; do not run against live agent homes.
---

# Verify TheHiveComb

TheHiveComb is a local skill gateway: a daemon (`thehivecomb v2 gateway serve`) serves the operator's skill vault to agent hosts over MCP (`search`, `describe`, `load`, `read_resource`, `catalog`), records usage and hint decisions in a SQLite store, scopes what each enrolled harness may see, and installs a router plugin into Claude Code, Codex, OpenClaw and Hermes. `thehivecomb init` does the first-run setup in one command: vault, gateway, hosts, and a check that a skill loads. This skill drives all of it the way a person or an agent host does.

One control CLI does everything: `.agents/skills/verify-thehivecomb/scripts/control.mjs` (executable, Node 26). All paths below are relative to the repo root.

```
C=.agents/skills/verify-thehivecomb/scripts/control.mjs
$C doctor | launch | drive <feature|all> | tool | rpc | gw | evidence | cleanup
```

## Isolation rules (read first)

- The live gateway at `~/.theangryskills` and port 4791, `~/.claude`, `~/.codex`, `~/.openclaw`, `~/.hermes`, the operator's real vault, and the account's launchd are never read, written, restarted or driven.
- The script enforces it, not this text. Every child process gets `HOME=<run>/home`, `TMPDIR=<run>/tmp` and `PATH=<run>/bin:<node dir>:/usr/bin:/bin`, and loses `OPENCLAW_*`, `CODEX_*`, `CLAUDE_CONFIG*`, `HERMES_*`, `THEANGRYSKILLS_*`, `THEHIVECOMB_*`, `GROK_*`, `MAP_*`, `VAULT_*`, `GATEWAY_*` and `FAKE_*` variables. `launch` refuses a root that overlaps a live folder or sits inside the repo.
- `HOME` alone does not isolate the product: it finds host binaries through the account's real home (`os.userInfo().homedir`: `~/.openclaw/bin`, `~/.local/bin`) and starts launchd jobs through `launchctl`. So `launch` writes stand-ins for `claude`, `codex`, `openclaw`, `hermes` and a refusing `launchctl` into `<run>/bin`, the first PATH entry. The stand-ins are the repo's own test fixtures (`dist/tests/fixtures`). The refusing `launchctl` makes `init` fall back to a background gateway, so no launchd job is created. `doctor` proves PATH resolves all five to `<run>/bin`.
- The vault is a fixture the script writes (four `verify-*` skills with `CANARY-` strings), and `init` makes its own sample vault under the run. Never pass the operator's vault to `--vault-root`.
- `gw` drives an allow-list (`enroll`, `list`, `revoke`, `usage`, `hint`, `scope`, `skills`, `types`, `pins`, `install`, `uninstall`, `assign`) and refuses the rest (`autostart`, `classify`, `index`: they load launchd jobs or call a paid model). `install`, `uninstall` and `assign` refuse to run unless the target's `--*-bin` and its home flag are given and sit inside the run. `pins` needs `--skills-dir` inside the run.
- After every `drive`, and in `doctor`, the script checks that none of the run's tokens exists in the real `~/.theangryskills/gateway/harnesses`, that no `<label>.plist` exists in the real `~/Library/LaunchAgents`, that `launchctl print` says the run's labels are absent, and that none of the run's pids listens on 4791. A hit makes the command exit 1.
- Kill only what you started. `cleanup` stops the run's gateway and the gateways `init` started in the background, each only after proving the pid is that gateway (its command line carries the gateway dir, or, where `ps` is not allowed, it is the listener on that gateway's port). Do not `pkill node`.
- No paid calls. `gw hint --action set` is refused unless `--base-url` (and any `--predict-base-url`) is a loopback stand-in; the hosted TypeSafe path is out of scope.

## Launch

```
$C launch            # add --rebuild to force `npm run build`
```

Builds `dist/` only if `src/` or `tests/` is newer, scaffolds the fixture vault and the stand-ins, enrolls an owner-vault harness (host `verify`), and starts `v2 gateway serve --port 0` detached. Ready means usable: `launch` returns once the gateway logs `listening`, and `doctor` then proves a real `search` returns the fixture skill. The latest run id is remembered in `/tmp/thehivecomb-verify/current`; pass `--run <id>` to address another.

Use a disposable box with Node 26 and `lsof` on `PATH`. `lsof` proves which process owns the listener; a successful HTTP response alone is not that proof. The agent-host CLIs are stand-ins, so this run does not prove a real agent session, the OpenClaw picker or context delivery.

For shortcut changes run `$C drive gateway-vault-mcp` after launch and doctor. Check both shortcut evidence files after cleanup. This covers MCP loads only. Run the sibling formal-verification-shortcuts skill for changes of scope.

## Doctor

```
$C doctor            # read-only; exit 0 only when the run is worth driving
```

Run it first, and again whenever anything looks off. Before a launch it checks Node 26 with `node:sqlite`, `dist/` built and fresh, the compiled stand-in fixtures, the launcher, and the verify root. With a live run it also checks PATH isolation, the refusing `launchctl`, the gateway pid, that the port is ours and not 4791, that a call without a token is HTTP 401, that `initialize` names the four-skill vault, that `search` returns `verify-landing-typography`, and that nothing leaked to the account. A failed fatal check exits 1 with the reason.

## Drive

Read `features/README.md`, then the feature file you need. Scripted journeys:

```
$C drive init                  # thehivecomb init on a clean throwaway machine: vault, gateway, hosts, check; dry run, idempotence, errors
$C drive install-hosts         # install and uninstall for claude, codex, openclaw, hermes: preview, apply, receipt, refusal, revocation
$C drive gateway-vault-mcp     # enroll + serve + MCP search/describe/load/read_resource/catalog, auth, transport guards, usage, read-only vault
$C drive hint-usage            # hint_record (incl. action=skipped), hint stats, the no-key hint path, replay and shadow ranking
$C drive harness-scope         # scope set/clear narrows one harness's search and load
$C drive usage                 # the usage text and exit codes of every command
$C drive inventory             # bounded fixture inventory snapshot
$C drive proof                 # read-only proof pack on stdout and in --output
$C drive handoff               # forbidden -y/--all and the observed delta of a stand-in npx
$C drive pins-crash-safety     # pins --apply killed at every filesystem change: native skills safe, ledger true, retry converges
$C drive all
```

Each step runs a real command or HTTP request, asserts the observable result, and exits 1 if any assertion fails. For a recipe the map does not script, drive by hand with the same building blocks. Every call is recorded under `evidence/adhoc/`:

```
$C tool search '{"query":"release notes"}'                 # one MCP tools/call
$C tool load '{"name":"verify-auth-audit"}'
$C rpc theangryskills/hint_record '{"action":"skipped"}'   # one raw JSON-RPC method
$C gw usage --action summary                               # `v2 gateway <op>`; --gateway-dir and --json are added
$C gw scope --action show --harness-id {harness}           # {vault} {harness} {gateway} {bin} {hosts} {run} expand to this run's values
$C gw install --target codex --vault-root {vault} --port 49555 --codex-bin {bin}/codex --codex-home {hosts}/codex-home
```

Prefer stable handles: tool names, handles from `search` (`v:` + 24 hex for skills, `r:` + 24 hex for resources) and `status`/`reason` fields. Never assert on scores or on handle values themselves.

## Evidence

Everything lands in `/tmp/thehivecomb-verify/<run>/evidence/`, outside the repo, and survives cleanup:

- `<feature>/NN-<step>.json`: the feature, step, entry point (the CLI command or MCP method used), the input, the full output, every assertion with its result, and `pass`. Every evidence file goes through one writer that replaces any token still enrolled in one of the run's gateways, and any `Bearer <token>` or `_API_KEY=<token>`, with `REDACTED_TOKEN`.
- `<feature>/result.json`: the per-step summary of that feature.
- `summary-<features>.json`: the summary `drive` printed, with the leak report.
- `adhoc/`: hand-driven `tool`, `rpc` and `gw` calls.
- `../gateway.log` and `../state.json` (token removed at cleanup): the gateway's stdout and the run record.

`$C evidence` lists the files. Proof standards:

- Exercise the real path: the MCP endpoint over HTTP with a bearer token, and the built `dist/src/cli.js` through `bin/thehivecomb`. No internal setters, no test-only endpoints, no editing the SQLite store.
- Capture the action and the resulting state through a second view: `usage --action summary` after a `load`, `scope --action show` after a `set`, the host's own files after an install, a revoked token refused after an uninstall, a skill loaded with the token an install wrote.
- Check side effects, not only replies: the vault digest before and after, the receipt, the generated `config.toml`, no token in a config the host keeps.
- Report an unreachable path with the attempted command and the unmet precondition. Do not report a skipped entry point as verified through another one. See each feature's Gotchas for what the stand-ins do not prove.
- Name the build you proved: `doctor` prints `branch@sha` and whether `src/` is dirty.

## Cleanup

```
$C cleanup
```

Stops the gateways this run started (SIGTERM, then SIGKILL after 5 s), removes the run's vault, gateway dir, fake homes and stand-ins, confirms the port is free, reports the leak check, and keeps `evidence/`, `gateway.log` and `state.json`. The output states `evidence_still_there`; it is false, and `ok` is false, for a run that was never driven. Run it after every failed attempt too, so a broken run does not strand a process or a port. If a run was lost, list `/tmp/thehivecomb-verify/*/state.json` and clean each by `--run <id>`.

## Helpers

- `scripts/control.mjs` is the only entry point. `$C` with no arguments prints its usage. `scripts/features/<name>.mjs` is one journey per feature (registered in `scripts/features/index.mjs`), and `scripts/lib/` holds the shared run state and the one evidence writer (`core.mjs`), the stand-in writer (`standins.mjs`), the inventory fixture flags (`fixtures.mjs`) and the pins fault-injection harness (`pins-crash.mjs`).
- `THEHIVECOMB_VERIFY_ROOT` moves the verify root (default `/tmp/thehivecomb-verify`). It must stay outside the repo and the live folders.
- `npm test` stays the repo's own suite, and `.agents/skills` is in the checked paths of `scripts/ratchet.mjs`, so lint and the no-comments check cover this skill's scripts. A green `npm test` is no proof of behavior against a live process.
- Keep the map honest with `/pstack:maintain-verification-skill`.

## Selection claims

For a saved paired V2 replay run `.agents/skills/verify-thehivecomb/scripts/check-selection.mjs "$BATCH_DIR"` with the directory containing six batch files. Each batch-ORDER-START.json holds picks (27 exact names or null in shipped V2 test order), tokens and ms. ORDER 0 and 1 designate forward and reversed candidate order. START is 0, 27 or 54. Missing files, wrong lengths or unlisted names invalidate the comparison. With no saved evidence report blocked.

This rescoring checks candidate membership and labels against the current build. It cannot certify which prompt was sent, model identity, order, cache freshness or token accounting. Preserve the runner, its version, raw receipts and failed attempts separately. Never infer task completion, picker reliability, cost savings or per-request latency from a batched selection score.

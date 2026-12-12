# Install on each host

An operator connects one agent host to the gateway with `v2 gateway install --target <host>` and removes it with `uninstall`. The install enrolls a harness for that host, writes the host's router plugin or skill and its MCP registration, and records a receipt for cleanup. Token storage varies by host. Treat configuration files and raw test evidence as private.

## Sub-features

- `install-preview` describes every change and the commands it would run, prints no token, and changes nothing (no host folder, no receipt, no harness).
- `install-claude` writes the router plugin into Claude Code's `skills/`, writes `installs/claude.token` (0600) and registers a user-scope HTTP MCP server with `claude mcp add`. A successful `mcp get` must report `Connected` for a healthy install.
- `install-codex` writes the router skill and a `[mcp_servers.theangry-skills]` table with a bearer header into `config.toml`.
- `install-openclaw` copies `integrations/openclaw` into `installs/openclaw-plugin`, keeps the token in `installs/openclaw.token`, and links, configures and enables the plugin only through OpenClaw's own `plugins` and `config` commands. A new managed install sets `hint` to the boolean `false`.
- `install-hermes` registers the gateway with `hermes config set`, keeps the token in Hermes's `.env`, and installs the router skill; `config.yaml` holds a `Bearer ${MCP_THEANGRY_SKILLS_API_KEY}` template, not the token.
- `install-receipt` records `installs/<host>.json` (state `installed`, the harness id, a hash of the token) and refuses a second install with `already_installed`.
- `uninstall` removes the host registration, the router files, the token file, the receipt and the harness, so the old token is refused (401) by the running gateway.

## How to get to it (user POV)

- The operator runs `thehivecomb v2 gateway install --target claude|codex|openclaw|hermes --gateway-dir <dir> --vault-root <dir> --port <n> --json` to preview, adds `--apply` to install, and `thehivecomb v2 gateway uninstall --target <host> --gateway-dir <dir> --json` to remove. Host binary and home are flagged with `--claude-bin`/`--claude-config-dir`, `--codex-bin`/`--codex-home`, `--openclaw-bin`/`--openclaw-state-dir`, `--hermes-bin`/`--hermes-home`; each bin flag must be an absolute path, and a home flag is valid only with its own target.
- `thehivecomb init` does the Claude Code and Codex installs for a new user (see init.md); OpenClaw and Hermes are installed with this command, as `init` prints.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0 for a live run.

- **Whole journey.** Run `$C drive install-hosts`. Sixteen steps print `PASS`: for each of claude, codex, openclaw and hermes, a preview, an apply, a refused second install, and an uninstall. The installs go into the run's own gateway, so the token each install wrote is used against a live gateway.
- **Preview.** `<n>-<host>-preview.json`: `status` is `preview`, `reason` is `nothing_changed`, the plan lists at least four changes, no 64-hex token appears, no host folder or receipt exists, and the host's harness count did not change. For OpenClaw the stand-in log shows it was asked only `plugins inspect`; for Hermes only `config path`, `config env-path` and `config get`.
- **Apply.** `<n>-<host>-apply.json`: `status` is `ok`, `reason` is `installed`, the token is not printed, a `owner_vault` harness for the host exists, the host's own token (read from `installs/<host>.token`, or Hermes's `.env`) loads `verify-landing-typography` from the running gateway (the `CANARY-BODY-landing-7f3a` text), the receipt says `installed` and holds no token, and the host-specific side effects hold: Claude's `claude mcp get theangry-skills` shows the run's URL, Codex's `config.toml` table, OpenClaw's `openclaw.json` (load path, enabled, three settings, no token) and its command log, Hermes's `config.yaml` template and 0600 `.env`.
- **Second install.** `<n>-<host>-second-install-refused.json`: `reason` is `already_installed`, exit non-zero, still one harness for the host.
- **Uninstall.** `<n>-<host>-uninstall.json`: `reason` is `uninstalled`, receipt and token file gone, `removed` includes `harness`, and the old token now gets HTTP 401 from the gateway.
- **By hand.** `$C gw install --target codex --vault-root {vault} --port <port> --codex-bin {bin}/codex --codex-home {hosts}/codex-home` previews; add `--apply` to install; `$C gw uninstall --target codex --codex-bin {bin}/codex --codex-home {hosts}/codex-home` removes. `gw` refuses a target whose `--*-bin` and home flag are missing or point outside the run.
- **Proof.** Quote `evidence/install-hosts/02-claude-apply.json` and `04-claude-uninstall.json` (and the same two for the host under test).

## Gotchas

- Every host binary is a stand-in from `dist/tests/fixtures`. The journey proves the commands TheHiveComb runs, the files and config it writes, and that the token works against the gateway. It does not prove the real Claude Code, Codex, OpenClaw or Hermes accepts them, and it does not prove the router skill changes what an agent does. The repo has an opt-in real OpenClaw test (`THEANGRY_REAL_OPENCLAW=1`) that is not run here.
- Uninstall is attempted after every apply, and the second-install step runs between them, so a failed step can leave a harness and a receipt in the run's gateway. `$C gw uninstall` with the same flags, or `$C cleanup`, removes them.
- Preview for OpenClaw runs one real stand-in command (`plugins inspect`) to check that the plugin id is free. That is the only host command a preview runs.
- The receipts and token files are the source of truth for what uninstall removes. A file the operator changed since install is kept and reported (`*_kept`), not deleted.
- Claude Code and Codex keep the receipt when they cannot finish cleanup. Inspect the reported items before retrying uninstall. The installer fault sweep covers these recovery paths separately.
- Claude Code with `CLAUDE_CONFIG_DIR` unset means its default folder. This skill always passes `--claude-config-dir`, so the default is never reached.

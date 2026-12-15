# Vault over MCP

An agent host connects to the gateway with a bearer token and finds, describes and loads skills from the operator's vault over MCP. The vault is read-only and says so. Search and catalog name their scope. An unknown or stale handle points to the next call. The CLI reports usage counts for loads, descriptions and file reads.

## Sub-features

- `shortcut-dollar` and `shortcut-slash` compare the full body and handle with the selected fixture. A missing shortcut must return `not_found` without a replacement.

- `auth` answers HTTP 401 `token_required` with no token or an unknown one.
- `transport-guards` refuses a GET (405), another path (404), a web `Origin` (403 `transport_denied`), a JSON-RPC batch (400), a non-JSON content type (415) and a broken body (400).
- `initialize` names the server `theangry-skills-gateway`, echoes the protocol version, and says the vault is read-only, ungoverned and uncertified, with its skill count.
- `tools/list` offers `search`, `describe`, `load`, `read_resource` and `catalog`, all read-only.
- `catalog` lists categories and counts.
- `search` returns ranked candidates with `v:` handles, and an empty list (not an error) for a miss.
- `describe`, `load` and `read_resource` return a skill's files, body and file text by handle, and `load` also accepts a name in any case.
- `errors` answer `query_required`, `unknown_name` with the closest names, `unknown_handle` and `stale_handle` with `current_handle`, each with a `next`.
- `usage` records the load, describe and read, visible in `v2 gateway usage --action summary`.

## How to get to it (user POV)

- The operator enrolls a harness with `thehivecomb v2 gateway enroll --gateway-dir <dir> --mode owner-vault --host <host> --vault-root <dir> --json`, which prints the token once, and starts the daemon with `thehivecomb v2 gateway serve --gateway-dir <dir> --port <n>`. `init` and `install` do both for a person.
- The agent host calls `POST http://127.0.0.1:<port>/mcp` with `Authorization: Bearer <token>`, or its model calls the `theangry-skills` MCP tools.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0 for a live run.

- **Whole journey.** Run `$C drive gateway-vault-mcp`. Eighteen steps print `PASS`; evidence is in `evidence/gateway-vault-mcp/`.
- **Auth.** `$C rpc initialize '{}' --no-token` returns HTTP 401 with `reason` `token_required`.
- **Search.** `$C tool search '{"query":"landing page typography"}'`. The first candidate is `verify-landing-typography`, with a `v:` handle, and `scope` is `all`.
- **Describe and load.** `$C tool describe '{"name":"verify-landing-typography"}'` lists `refs/guide.md`. `$C tool load '{"name":"verify-landing-typography"}'` returns a body containing `CANARY-BODY-landing-7f3a`, an `r:` handle for the file, `governed` false and `certified` false.
- **Read a file.** `$C tool read_resource '{"handle":"<r: handle from load>"}'` returns `CANARY-GUIDE-TEXT-7f3a`.
- **Errors.** `$C tool load '{"name":"verify-landing-typograph"}'` answers `unknown_name` and names `verify-landing-typography` among `closest`.
- **Usage, second view.** `$C gw usage --action summary` lists `verify-landing-typography` with `loads`, `describes` and `reads` of at least 1.
- **Read-only vault.** The step `vault-unchanged` compares a digest of the vault before and after the calls. The step `stale-handle` edits `verify-sql-review`, shows the old handle answering `stale_handle`, loads `current_handle`, and restores the file.
- **Proof.** Quote `evidence/gateway-vault-mcp/03-initialize.json`, `08-describe.json` and `18-stale-handle.json`.

## Gotchas

- Handles (`v:` + 24 hex, `r:` + 24 hex) are opaque and change when a skill changes. Assert on names, `status`, `reason` and `CANARY-` text, never on a handle value.
- The gateway re-reads the vault on a call, but a file watcher batches edits: the stale-handle step waits about a second after each edit. An immediate load can still see the old file.
- Counting a use never changes an answer. A usage store that cannot be written does not stop a load, so the usage view can lag; the step polls for up to five seconds.
- The vault is the fixture, not the operator's. Never point `--vault-root` at a real skills folder from this skill.
- The browser-style `Origin` check uses a fetch header; a client that cannot set `Origin` cannot exercise that guard. The `Host` guard (`transport_denied` for a non-loopback host) is not driven here because a fetch cannot override `Host`.

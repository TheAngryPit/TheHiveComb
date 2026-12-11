# Harness scope

An operator narrows one enrolled harness to a subset of the vault. After the change, that harness's search and load cannot see the other skills, and the change takes effect on its next call with no restart. Only the CLI changes a scope.

## Sub-features

- `scope-show` reports whether a harness reaches the whole vault or a selection.
- `scope-suggest` lists what this enrolled harness loaded through the gateway.
- `scope-preview` shows what a change would do and changes nothing without `--apply`.
- `scope-set` applies a selection of skills (or categories).
- `scope-narrows-search` hides out-of-scope skills from `search`, with `scope: "selected"` in the answer.
- `scope-narrows-load` answers `not_found` for an out-of-scope skill, with the same reason as a skill that does not exist.
- `scope-clear` restores the whole vault.

## How to get to it (user POV)

- The operator runs `thehivecomb v2 gateway scope --gateway-dir <dir> --harness-id <id> --action show|suggest|set|add|remove|clear [--skill a,b] [--category id] [--apply] --json`.
- The harness's agent then calls `search` or `load` and sees only the scoped skills.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0 for a live run.
- The run's harness has no scope (a new harness reaches the whole vault).

- **Whole journey.** Run `$C drive harness-scope`. Seven steps print `PASS`; evidence is in `evidence/harness-scope/`.
- **Show.** Run `$C gw scope --action show --harness-id {harness}`. `scope` is `all` and `reaches` is 4.
- **Preview.** Run `$C gw scope --action set --skill verify-auth-audit --harness-id {harness}`. `status` is `preview`. A second `show` still says `all`.
- **Apply.** Run `$C gw scope --action set --skill verify-auth-audit --harness-id {harness} --apply`. `show` now says `selected`, `reaches` 1, `of` 4.
- **Search narrowed.** Run `$C tool search '{"query":"landing page typography"}'`. The landing-page skill is not a candidate, `scope` is `selected`, `total_skills` is 1. Run `$C tool search '{"query":"authentication session audit"}'`. `candidates[0].name` is `verify-auth-audit`.
- **Load narrowed.** Run `$C tool load '{"name":"verify-landing-typography"}'`. `status` is `not_found`, `isError` is `true`.
- **Clear.** Run `$C gw scope --action clear --harness-id {harness} --apply`, then repeat the landing-page search. `verify-landing-typography` is the first candidate again.
- **Out of scope looks like unknown.** `load` of an out-of-scope skill and `load` of a skill that does not exist answer with the same `reason`, so a harness cannot probe what it was denied.
- **Suggest.** After a `$C tool load '{"name":"verify-auth-audit"}'`, run `$C gw scope --action suggest --harness-id {harness}`. `used` lists `verify-auth-audit`: the suggestion is seeded from what this harness actually loaded.
- **Proof.** Quote `evidence/harness-scope/04-set-apply.json`, `05-search-narrowed.json` and `07-clear.json`.

## Gotchas

- Always `clear` before finishing. A harness left scoped makes `doctor`'s search check and the other features fail. `drive harness-scope` clears at its last step, but a failure midway can leave the scope set: run `$C gw scope --action clear --harness-id {harness} --apply`.
- A scope change is a CLI-only operation. The harness cannot widen its own scope through MCP.
- `scope` takes a harness id, not a host name. `{harness}` expands to the run's id in `$C gw`.
- `suggest` reads the usage the gateway recorded, which is written asynchronously. The journey loads a skill, then polls `suggest` for up to five seconds.

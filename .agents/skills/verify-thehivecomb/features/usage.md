# Usage text

`thehivecomb` answers a missing command, an unknown command, a missing `--json`, a bad `init` option, `--help` and the `v2` family with a stable exit code and message. A script can tell a typo (exit 2, usage on stderr) from a request for help (exit 0, usage on stdout).

## Sub-features

- `missing-command` and `unknown-command` exit 2 with `Unknown command: (missing)` or `Unknown command: bogus` and the usage text on stderr, and nothing on stdout.
- `missing-json` rejects `inventory` without `--json`.
- `unknown-init-option` rejects `init --bogus` with `Unknown init option: --bogus`.
- `bad-init-hosts` rejects `init --hosts bogus` with the `--hosts takes claude, codex` message.
- `help-is-not-an-error` makes `--help` exit 0 with the usage text on stdout and an empty stderr.
- `banner-lists-the-commands` checks the usage text names `init`, `v2 gateway`, `inventory --json`, `handoff --json` and `proof --json`.
- `v2-family` checks `v2` alone, `v2 gateway --help` and `v2 gateway` with no operation.

## How to get to it (user POV)

- An operator or a script runs `thehivecomb` with no arguments, with a mistyped command or option, or with `--help`.
- Nothing else is needed: no vault, no gateway and no host.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0. Every case runs `bin/thehivecomb` with `HOME` and `TMPDIR` under the run, so nothing touches the account.

- **Whole journey.** Run `$C drive usage`. Eight steps print `PASS`; evidence is in `evidence/usage/`.
- **A typo.** Run `bin/thehivecomb bogus`. Exit 2, `Unknown command: bogus` and the usage text on stderr, empty stdout.
- **Help.** Run `bin/thehivecomb --help`. Exit 0, usage on stdout, empty stderr.
- **The v2 family.** `bin/thehivecomb v2` exits 1 with `Unknown v2 command: (missing)` and does not print the top-level usage. `bin/thehivecomb v2 gateway --help` exits 0 with text. `bin/thehivecomb v2 gateway` with no operation exits 2.
- **Proof.** Quote `evidence/usage/` files for the exit codes, and say which stream held the text.

## Gotchas

- The exit codes differ on purpose: the top-level parser exits 2, the `v2` family exits 1 for a missing `v2` subcommand and 2 for a missing gateway operation. A change that makes them uniform needs the journey updated with it.
- The assertions match message fragments, not whole usage text, so a reworded help line does not fail the journey. A removed command line does.
- Never assert on the usage text of a command that needs a real host. The usage text is the only thing this feature covers.

# Handoff

`thehivecomb handoff --json` runs an operator-facing command (by default `npx skills`), rescans the same bounded roots before and after, and prints `theangryskills.handoff.v1`. The command's own output is context only. The proof is the observed install delta.

## Sub-features

- `handoff-requires-json` rejects `handoff` without `--json` (exit 2).
- `handoff-forbid-automation` rejects `-y` and `--all` passed through `--npx-arg` before anything is launched (exit 2, `Forbidden prompt automation flag: <flag>`).
- `handoff-fake-npx` runs a stand-in command against a copy of the codex fixture and reports the delta: `observed-new` is new, `codex-alpha` is modified (different content hashes), `duplicate-tool` is removed, and `command_context.proof_role` is `context_only_not_install_proof`.

## How to get to it (user POV)

- Run `thehivecomb handoff --json [inventory root and evidence flags] [--npx-command <executable>] [--npx-arg <arg>] [--npx-cwd <path>]`.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0. Each case copies `tests/fixtures/basic/codex` under `<run>/tmp/handoff`, so the checked-in fixtures are never mutated. The "npx" is `node tests/fixtures/fake-npx-skills.js`, never a real `npx skills`.

- **Whole journey.** Run `$C drive handoff`. Four steps print `PASS` (the requires-json check, the two forbidden flags and the stand-in run); evidence is in `evidence/handoff/`.
- **Forbidden flag.** `handoff --json --codex-root <copy> --npx-command <node> --npx-arg -y` (and `--all`) exits 2 with the forbidden-flag message, and the copy has no `observed-new` directory.
- **Stand-in handoff.** The same command without a forbidden flag, plus `--native-security-evidence tests/fixtures/native-security/npx-security.json`, `--npx-arg tests/fixtures/fake-npx-skills.js` and `THEANGRYSKILLS_FAKE_TARGET_ROOT=<copy>`, exits 0. The delta is as above, and the files on disk agree (`observed-new/SKILL.md` exists, `duplicate-tool` is gone).
- **Proof.** Quote `evidence/handoff/04-fake-npx-observed-delta.json`.

## Gotchas

- Never run a real `npx skills` in verification. It would install into the operator's folders and call the network.
- Success text in `command_context.stdout` is not install proof. Assert the observed delta and the files on disk.
- Copy the fixture first: the stand-in appends to `codex-alpha/SKILL.md` and deletes `duplicate-tool`.
- The schema name `theangryskills.handoff.v1` is the product's own identifier.

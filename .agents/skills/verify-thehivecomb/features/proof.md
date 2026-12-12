# Proof pack

`thehivecomb proof --json` prints a read-only evidence pack (`theangryskills.proof.v1`) built from the same bounded inventory, and `--output <path>` also writes it to a file, creating the parent folders. The pack says what was observed and does not claim a mutation succeeded without an observed delta.

## Sub-features

- `proof-requires-json` rejects `proof` without `--json` (exit 2).
- `proof-stdout-pack` prints the pack: versioned schema, `run_policy.read_only` and `bounded_roots_only` true, `mutation_success_claim` set to `not_claimed_without_observed_delta`, the fixture counts (6 roots, 6 agent runtimes) and `forbidden_actions_occurred` set to `no`.
- `proof-output-file` writes the same JSON to `--output <path>`, with missing parent folders created, and the file matches stdout.
- `proof-output-not-on-inventory` shows `--output` belongs to `proof` only: `inventory --output` exits 2 and writes nothing.

## How to get to it (user POV)

- Run `thehivecomb proof --json [root and evidence flags] [--output <path>]`.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0. The fixture flags are the same as the `inventory` feature, and `--output` points under `<run>/tmp/proof`.

- **Whole journey.** Run `$C drive proof`. Four steps print `PASS`; evidence is in `evidence/proof/`.
- **Pack on stdout.** Check the fields above. The pack's counts follow the checked-in fixtures.
- **File output.** After the process exits, the file exists at `<run>/tmp/proof/nested/proof-pack.json`, its parent folders were created, and its JSON equals the pack on stdout.
- **Output flag on the wrong command.** `bin/thehivecomb inventory ... --output <path>` exits 2 and the path does not exist afterwards.
- **Proof.** Quote `evidence/proof/02-stdout-pack.json` and `03-output-file.json`.

## Gotchas

- Check the file after the process has exited, not from its stdout. A path that was printed is not a path that was written.
- The pack keeps the `theangryskills.proof.v1` schema name. That is the product's own identifier.
- `proof` reads the same roots as `inventory`. The fixture flags provide explicit roots. Use `--no-default-roots` for an empty scan.
- A pack that says `read_only: true` is the product's claim. The journey checks the field and the written file. It does not diff the fixture tree, so a change that makes `proof` write into a root needs a before and after tree check added here.

# Inventory

`thehivecomb inventory --json` prints a read-only snapshot (`theangryskills.inventory.v1`) of the skills installed under a bounded set of roots. It never scans outside the roots it is given, and it never changes anything.

## Sub-features

- `inventory-requires-json` rejects `inventory` without `--json` (exit 2, usage text).
- `inventory-empty` with `--no-default-roots` and no root flag returns a valid snapshot with no roots and no installations.
- `inventory-fixture` over the repo's fixture roots lists at least six installations, including `codex-alpha`, `collision-tool`, `drift-tool`, `risky-skill` and `local-untracked`, a bounded scan policy, and no forbidden action that occurred. `codex-alpha` carries the alias and source its own `SKILL.md` frontmatter names.
- `inventory-deterministic` shows two identical scans produce the same snapshot once timestamps are removed.

## How to get to it (user POV)

- Run `thehivecomb inventory --json [--no-default-roots] [root and evidence flags]` and read the JSON on stdout.
- The default roots are the operator's real skill folders. This skill never uses them.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0. The fixture roots are the repo's own `tests/fixtures/...` folders. `scripts/lib/fixtures.mjs` lists the flags (`--codex-root`, `--claude-root` and the rest) and supplies explicit roots. Only the empty scan needs `--no-default-roots`.

- **Whole journey.** Run `$C drive inventory`. Four steps print `PASS`; evidence is in `evidence/inventory/`.
- **Needs `--json`.** `bin/thehivecomb inventory` exits 2 with `inventory currently requires --json`, and stdout is empty.
- **Empty scan.** `bin/thehivecomb inventory --json --no-default-roots` exits 0, `schema_version` is `theangryskills.inventory.v1`, `roots` and `installations` are empty.
- **Fixture scan.** The step runs the flags from `scripts/lib/fixtures.mjs`. Check the slugs, `scan_policy.bounded` and `scan_policy.configured_roots_only` are `true`, and every `forbidden_actions` row has `occurred: false`.
- **Determinism.** The step runs the scan twice and compares the snapshots with every `*_at`, `time`, `timestamp` and `generated` field removed.
- **Proof.** Quote `evidence/inventory/03-fixture-inventory.json`.

## Gotchas

- The snapshot keeps the `theangryskills.inventory.v1` schema name. That is the product's own identifier, not a typo.
- Pass explicit fixture roots or `--no-default-roots` on JSON scans. Omitting both would select the operator’s default roots.
- The fixture folders are checked in. This feature never copies or mutates them. `handoff` is the feature that works on a copy.
- Counts such as "at least 6 installations" follow the checked-in fixtures. A new fixture folder changes the count and the assertion with it.

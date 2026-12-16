---
name: verify-comb-library
description: Verify TheHiveComb library import, advice across native and vault skills, and inventory auditing through its CLI using disposable roots. Use for changes to vault import, advice or audit, or to confirm that these behaviors still work.
---

# Verify Comb library workflows

Run the real compiled CLI against temporary skill roots. This proof covers local import, no-overwrite behavior, source provenance in advice, inventory audit, and the absence of implicit activation. It does not install from the network or inspect the operator's real skill folders.

## Doctor

From the repository root, confirm Node is available, `dist/src/cli.js` exists, and the command `./bin/thehivecomb --help` reaches the CLI. Build with `npm run build` if the compiled CLI is missing or stale.

## Drive

Run the disposable journey:

```sh
node .agents/skills/verify-comb-library/scripts/verify.mjs
```

The helper makes a temporary `HOME`, vault, native skills directory, and source skill. It calls the compiled CLI as a child process and deletes its fixture after success. It asserts:

- `import <source> --vault-root <vault>` previews without writing.
- Adding `--apply` copies a valid `SKILL.md` into the vault and preserves its content.
- A repeated import refuses to overwrite the existing skill.
- `advise <query> --vault-root <vault> --native-root <native>` returns JSON candidates with `name` and `sources`, preserving whether each match came from `native`, `vault`, or both.
- `audit --native-root <native> --vault-root <vault>` returns machine-readable inventory and provenance for both roots.
- Neither advice nor audit writes a receipt, changes a skill, or activates a skill.

The fixture uses no network, external account, model, live gateway or real user data. It records CLI exit codes and parses JSON. If a command or output contract differs, update this skill only after confirming the product behavior and its accepted interface.

## Evidence

The helper prints one JSON result with each assertion, CLI exit status and `pass`. A non-zero exit means the journey failed. Keep the output with the task's verification evidence. Do not claim live ClawHub or npm-source installation from this local fixture.

## Cleanup

On success the helper removes only its own `mkdtemp` fixture. On failure it prints the fixture path for inspection and leaves it in the system temporary directory.

## Coverage and sync

Coverage is limited to the local import, advice and audit CLI contracts above. It does not cover network installers, permissions, native harness autocomplete or large-vault performance. Add those checks when the relevant product surfaces are implemented. Sync commit: 8f7056e; advance this after confirming this procedure matches the shipped code.

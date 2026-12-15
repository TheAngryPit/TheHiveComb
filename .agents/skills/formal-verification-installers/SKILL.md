---
name: formal-verification-installers
description: Re-checks the Claude Code and Codex installers (gateway install and uninstall, the receipt journal, rollback after a failed or crashed step) against every single failure and every crash point in their step sequence. Use after any change to src/gateway/install-common.ts, install.ts, install-codex.ts, install-codex-hook.ts, owned-file.ts or the enrollHarness and revokeHarness functions in registry.ts, and before saying an installer change is safe.
---

# Formal verification: host installers

## What this protects

`thehivecomb v2 gateway install` edits a person's own Claude Code or Codex setup: plugin and skill files, the host's MCP config, a hook, and a bearer token. Every step can fail or be killed halfway. The installers promise that whatever happens, `uninstall` can still find and remove what was done, and the person's own config comes back as it was. A break leaves a half-edited host config, a live token nobody remembers, or an installer that says "uninstalled" while its files stay.

## What was verified and how

The check runs the real compiled installers (`dist/src/gateway/install.js` and `install-codex.js`) against fake `claude` and `codex` commands from `tests/fixtures/`, in a throwaway home. It wraps every `fs.promises` call, every file-handle call and every `spawnSync` call, so each one is a numbered step. For every step of an install and of an uninstall it re-runs the whole thing with one fault at that step, then looks at the disk:

- `crash`: the process dies at that step; nothing after it runs.
- `fail_before`: the step does nothing and reports an error (for a read, it fails).
- `fail_after`: the step takes effect, then reports an error (a command that timed out after it did its work). Not applied to `open`.
- Install only: a `fail_before` at every writing step, then a second fault (`crash` or `fail_before`) at every later writing step, which is the rollback.

After each run a clean `uninstall` is run too. Nothing is mocked inside the installers: what is exercised is the shipped code, the way a person's machine meets it.

Tool: Node 26 (CI pins 26.14.0). Run in a disposable box. This is bounded fault-injection coverage of real code and temporary files, not a TLA+ model, a proof, or a claim about all schedules. The unrelated Claude fixture registration points at loopback so the fallback listing never depends on an external server.

### Properties

| Property | In one sentence | Harm if it breaks |
| --- | --- | --- |
| `journal-covers-artifacts` | At every step of an install, whatever holds a token or edits a host (registry entry, token file, MCP registration, plugin, config table, hook) is named by a receipt; and uninstall never deletes the receipt while the token is still registered. | A live token or a host edit that no uninstall can find. |
| `failure-leaves-no-residue` | An install that fails and rolls back leaves no file, registration, token or config edit, and the person's own config is byte for byte as before. | A half-installed host. |
| `failure-keeps-journal` | When rollback cannot finish, the receipt stays. | The unfinished cleanup is forgotten. |
| `success-is-real` | When install says ok or degraded, the receipt says installed and every artifact exists. | "Installed" that does nothing. |
| `uninstall-claim-is-true` | When uninstall answers `uninstalled` with nothing kept, nothing of ours is left and the person's config is as before. | "Clean" while files stay. |
| `recovery-reaches-clean` | After any one fault or crash, a fault-free `uninstall` ends with nothing of ours left and the person's config as before; when uninstall said it kept something, no live token stays registered. | Leftovers `uninstall` cannot reach. |

### Bounds

- Hosts: Claude Code (scenarios: existing `.claude.json`, none) and Codex (existing config and hooks, nothing yet, config without a final newline).
- One process, one operator. No concurrent installers, no operator edits during a run.
- A crash falls between two steps. Power loss and torn writes are not modeled.
- Level 2 (the default run) is two faults deep and only for install. Three faults, and level 2 for uninstall, are not run.
- Reads fail with an EIO-like error; the check does not try each errno.

## Run it

```
npm run build
node --test .agents/skills/formal-verification-installers/check/config-oracles.test.mjs
node --test .agents/skills/formal-verification-installers/check/regressions.test.mjs
node .agents/skills/formal-verification-installers/check/run.mjs
```

Run with `--quick` for single faults only. Use `--shards 2` to limit parallel work, `--host claude|codex` to select a host, `--brief` for one line per finding and `--no-build` after a fresh build. Exit 0 means the observed signatures match `check/baseline.json`. Exit 1 means a new or vanished finding. Exit 2 means the harness itself broke. A trace mismatch usually means an installer's steps moved.

To replay one schedule with the full step list (the step numbers come from the report):

```
node .agents/skills/formal-verification-installers/check/replay.mjs claude existing-config uninstall 22:fail_before
```

To prove the check still catches breaks (copies the code to a scratch folder, breaks it there, never touches your tree):

```
node .agents/skills/formal-verification-installers/check/prove-breaks.mjs
```

## Real bug or modeling error

Read the reported step list first: it uses the installer's own names. Then:

1. A `harness errors` section, or exit 2, is a harness problem. The installer's steps changed; update `check/hosts.mjs` or the fake, never the property.
2. A violation names a leftover or a claim. Open the code the step list points at and check by hand that a person could meet it: a read that fails with EIO, a command that times out after it worked, a process that is killed. If the schedule cannot happen outside the fault injector, the harness is wrong.
3. The check sees only what `snapshot()` in `check/hosts.mjs` lists. When an installer starts writing a new file, registration or config edit, add it to `snapshot()` and `installed()` in the same change, or the check is blind to it.
4. Do not loosen an oracle in `check/explore.mjs` to make a finding go away. A finding is fixed in `src/` or accepted in `check/baseline.json` with a note and the owner's decision.
5. A property that never fails proves nothing: after you add a property or an artifact, add a break for it in `check/breaks.json` and run `prove-breaks.mjs`.

## Findings and recovery

The full sweep on `8c37dae` reproduced 34 accepted signatures across F2–F5. The same fixtures on `e48fbd9` needed no exceptions. Keep `check/baseline.json` empty unless an owner accepts a documented finding. Both a new signature and a vanished one must be investigated.

| Historical failure | Recovery checked |
| --- | --- |
| F1. Claude could report success without confirming removal. | [#15](https://github.com/TheAngryPit/TheHiveComb/pull/15) keeps the registration and receipt when the host cannot confirm its state. |
| F2. Inspection errors could make uninstall forget files. | Unreadable files and incomplete cleanup keep the receipt. A later uninstall can finish. |
| F3. A crash could publish empty files. | Write the contents to a staging path derived from the receipt, then link the completed file into place. A retry also checks staging paths. |
| F4. Creating a new Codex config could leave an empty file. | Stage a new config before publication. Undo removes a matching staged file and preserves pre-existing config bytes. |
| F5. Rollback could lose track of empty folders after a failed removal. | Propagate the failure and keep the journal until cleanup finishes. |

The checks track the named host artifacts, token registrations and receipt-derived staging paths. Other scratch files such as receipt-write `.tmp-*` files are recorded separately and fall outside these properties.

## Scratch breaks (prove-breaks)

Each row is a break that the named property must catch. `check/breaks.json` holds the exact edits.

| Break | Property that catches it |
| --- | --- |
| Harness enrolled before the `installing` receipt is published | `journal-covers-artifacts` |
| Rollback no longer revokes the harness | `failure-leaves-no-residue` |
| Claude rollback no longer removes the plugin files | `failure-leaves-no-residue` |
| Install ignores a failed `claude mcp add` | `success-is-real` |
| Rollback deletes the receipt although a step failed (second fault) | `failure-keeps-journal` |
| Claude uninstall deletes the receipt before revoking the harness | `journal-covers-artifacts` |
| Codex removal also trims the person's trailing newline | `recovery-reaches-clean` |
| Codex rollback leaves its config table | `failure-leaves-no-residue` |
| Codex rollback leaves its hook | `failure-leaves-no-residue` |
| Codex uninstall counts an unremoved table as removed | `uninstall-claim-is-true` |
| Claude leaves a staged token after install | `success-is-real` |
| Codex leaves a staged config after install | `success-is-real` |

## Coverage record

Sync commit `a32b9ed`. On macOS with Node 26.15.0, the two-shard sweep exercised 5,413 schedules with zero findings. On Linux arm64 with Node 26.14.0, the full two-shard sweep exercised 5,213 schedules with zero findings. All 12 deliberate breaks were detected. Counts depend on path depth and sharding, so compare signatures and inspect the operation trace when counts change.

| Code | What the check covers |
| --- | --- |
| `src/gateway/install-common.ts` | `installGateway` and `runInstall` (journal, enroll, steps, publish, rollback order), `publishReceipt`, `removeReceiptIfOurs`, `createFile`, `createStagedFile`, `stagedFileFor`, `removeTokenFile`, `uninstallFiles`, `removeManagedFiles`, `plainDirectory`, `inspectDirectory`, `openUninstall`, `uninstalled` |
| `src/gateway/install.ts` | `installClaude` (steps, rollback) and `uninstallClaude` |
| `src/gateway/install-codex.ts` | `installCodex` (steps, rollback), `uninstallCodex`, `removeTable`, `undoConfigEntry`, `replaceConfig`, `ourTable` |
| `src/gateway/install-codex-hook.ts` | `installCodexHook`, `removeCodexHook` as called by the two above |
| `src/gateway/registry.ts` | `enrollHarness` and `revokeHarness`, as the installers call them |

When any of these files changes after the sync commit, run the check, then compare what `snapshot()` and `installed()` in `check/hosts.mjs` list with what the installers now write, including receipt-addressed staged files. Move the sync commit above forward only after both match at the new commit.

### Host approval

The Codex snapshot checks the hook file, token, and registration. Codex can still mark the registered hook as new and skip it. On an authorized host, inspect the specific `UserPromptSubmit` entry in the Codex hook review screen. Report registration, trust, and execution separately. Leave trust decisions to the operator. Test execution with a synthetic shortcut and check the matching gateway event before claiming delivery.

### Not covered

- The OpenClaw and Hermes installers' own steps (they share `install-common.ts`, so the shared journal and rollback are covered through Claude and Codex).
- Two installers or an operator editing at the same time; a crash that tears a write; power loss.
- Anything outside install and uninstall: the pins crash-safety journal, `init` re-run behavior, usage-store concurrency.
- That the fakes in `tests/fixtures/` behave like the real `claude` and `codex` for every error. The real `claude mcp get` wording for a missing server is not assumed anywhere in the check.

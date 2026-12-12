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

About 2 minutes on 12 cores (4,773 schedules). For a quick look (single faults only, about 40 seconds): add `--quick`. Options: `--host claude|codex`, `--brief` (one line per finding), `--no-build`. Exit 0 means no violation beyond the known findings below; 1 means a new or a vanished finding; 2 means the harness itself broke (read the message: a trace that no longer matches means the installer's steps moved and the check needs updating).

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

## Known findings

These findings were first recorded on `6a9f16d`. `check/baseline.json` retains the unresolved signatures. A complete run also fails if a recorded signature disappears: replay and confirm the behavior changed before retiring that entry.

- F1 (fixed by [#15](https://github.com/TheAngryPit/TheHiveComb/pull/15)): Claude uninstall no longer announces removal when it cannot confirm the MCP registration state. Both historical F1 signatures were absent in the full `4387635` sweep after correcting the local fixture. No other baseline entry was retired.
- F2, uninstall treats a failed read as "not there" and then drops the receipt. In `uninstallClaude` and `uninstallCodex`, `fs.lstat(target).catch(() => null)` then `continue`; `removeFiles` swallows the `rmdir` error; in Claude, `removeTokenFile` returns `gone` when `lstat` fails. Counterexample: `lstat` of `skills/theangry-skills/SKILL.md` (or `hooks/hooks.json`, or `installs/claude.token`) fails once. Uninstall answers `uninstalled`, kept empty, deletes the receipt, and the file or the empty folder stays. A failed `realpath` or `readFile` is reported as `modified_kept`, which is honest, but the receipt is still deleted (Claude always; Codex unless a config or hook entry was kept), so the next uninstall says `not_installed`. The leftover plugin files include the prompt hook; what Claude Code does with that hook once the token file is gone was not checked.
- F3, a crash between creating a file and writing it leaves an empty file that blocks reinstall. `fs.open(..., O_EXCL)` runs, `written.push(target)` runs, the process is killed before `handle.writeFile`. Plugin or skill files, the Claude token file, and the Codex skill file are affected. Uninstall compares the receipt's sha256, finds an empty file, answers `uninstalled_with_leftovers` with `modified_kept:<file>` (or `token_file_changed_kept`), and leaves it. A new install is refused (`plugin_path_exists`) until the person deletes the file by hand. The report is honest; no token is live.
- F4, Codex: a failed install leaves an empty `config.toml` when none existed. `replaceConfig` creates it with `O_EXCL` and writes after; if the write fails or the process dies between, the empty file stays. Rollback calls `removeTable`, finds no table, answers `gone`, and never removes the file although the receipt says `created_config: true`. The person's `CODEX_HOME` now has a file that was not there. The baseline accepts only this empty file in the `nothing-yet` fixture, not a missing or modified pre-existing file.
- F5, rollback swallows a failed `rmdir`. When the last step of removing the plugin (Claude) or skill (Codex) folder fails after the files are gone, `removeFiles` ignores it, rollback reports complete, and the receipt is deleted. The empty `skills/theangry-skills` folder stays, no receipt names it, `uninstall` says `not_installed`, and the next install is refused until the person deletes the folder. Needs a second fault, so it only shows in the full run.

Not found: a token left valid. In every run the registry entry is revoked whenever rollback or uninstall said it finished, and the receipt was never deleted while the token was still registered. Within the bounds above, the "token left valid after uninstall" harm did not occur.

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

`recovery-reaches-clean` and `uninstall-claim-is-true` also fail on the real code (F1 to F5). That is how they are shown to fail; the Codex rows above show they catch a new break as well.

## Coverage record

Historical baseline: `6a9f16d` (TheHiveComb `main`). Do not treat its known findings as current or advance the sync commit until the full sweep and its negative controls have run against a named revision.

| Code | What the check covers |
| --- | --- |
| `src/gateway/install-common.ts` | `installGateway` and `runInstall` (journal, enroll, steps, publish, rollback order), `publishReceipt`, `removeReceiptIfOurs`, `createFile`, `createStagedFile`, `stagedFileFor`, `removeTokenFile`, `removeFiles`, `plainDirectory`, `plainDirectoryForCleanup`, `openUninstall`, `uninstalled` |
| `src/gateway/install.ts` | `installClaude` (steps, rollback) and `uninstallClaude` |
| `src/gateway/install-codex.ts` | `installCodex` (steps, rollback), `uninstallCodex`, `removeTable`, `undoConfigEntry`, `replaceConfig`, `ourTable` |
| `src/gateway/install-codex-hook.ts` | `installCodexHook`, `removeCodexHook` as called by the two above |
| `src/gateway/registry.ts` | `enrollHarness` and `revokeHarness`, as the installers call them |

When any of these files changes after the sync commit, run the check, then compare what `snapshot()` and `installed()` in `check/hosts.mjs` list with what the installers now write, including receipt-addressed staged files. Move the sync commit above forward only after both match at the new commit.

### Not covered

- The OpenClaw and Hermes installers' own steps (they share `install-common.ts`, so the shared journal and rollback are covered through Claude and Codex).
- Two installers or an operator editing at the same time; a crash that tears a write; power loss.
- Anything outside install and uninstall: the pins crash-safety journal, `init` re-run behavior, usage-store concurrency.
- That the fakes in `tests/fixtures/` behave like the real `claude` and `codex` for every error. The real `claude mcp get` wording for a missing server is not assumed anywhere in the check.

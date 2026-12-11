# Pins crash safety

`thehivecomb v2 gateway pins --apply` (pin, unpin, adopt, undo) rewrites the skills folder a harness reads every session (`~/.claude/skills`, `~/.codex/skills` and the like). It writes its intent to a journal before it touches the folder, and recovers a run that died. A bug here deletes or corrupts an operator's own skills, and ordinary tests only see runs that finish. This journey kills the real pins code at every filesystem change and checks what is left.

## Sub-features

- `crash-pin-two`, `crash-pin-then-unpin`, `crash-pin-then-undo` and `crash-adopt-then-unpin` run one scenario each. Every command of the scenario is killed just before its 1st, 2nd, ... Nth filesystem change, and the recovery that follows is killed again at each of up to 12 steps of its own. The operator then clears the lock, as the CLI tells them to, and a later run settles.
- **P1 native safe.** Anything in the harness folder the app did not create or adopt is never removed or changed, at any moment. Harm: an operator's own skill vanishes.
- **P2 no displaced.** After a settling run, nothing is left moved aside under a `<name>.claim-...` name. Harm: a skill silently disappears from the harness.
- **P3 ledger true.** After a settling run, the ledger's links are exactly the app's links in the folder, each pointing where it was recorded. Harm: the app forgets a link it made (never removed again), or believes in one that is not there.
- **P4 settled.** After a settling run, no journal entry is still `applying`.
- **P5 retry converges.** For pin and unpin: crash, settle, run the same command again, and the folder ends exactly as a run without a crash leaves it.
- `harness-refuses-a-root-outside-the-run-tmp` shows the harness refuses a scratch root outside the run's `TMPDIR`, and `scratch-folders-removed` shows no scratch world is left behind.

## How to get to it (user POV)

- An operator runs `thehivecomb v2 gateway pins --action pin|unpin|adopt|undo --harness <host> --skills-dir <folder> --vault-root <vault> --apply` on a harness whose skills folder holds their own skills next to the vault's links. The process can die at any time (power, `kill`, a full disk). The next `--apply` recovers, and a leftover lock (`pins_locked`) is removed by hand.
- The covered code is `src/pins/projection.ts`, `src/pins/ledger.ts`, `src/gateway/owned-file.ts` and `src/gateway/lock.ts`.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0, so `dist/` is built from the code under test. The journey needs no served gateway and no host: `scripts/lib/pins-crash.mjs` builds its own vault, harness folder and gateway folder under `<run>/tmp/pins-crash` and removes them as it goes.
- The world is a vault with `alpha`, `beta`, `gamma`; a harness folder holding a native skill folder `own-skill`, a native file `own-file.md`, and `beta` linked by hand (not by the app). `beta` belongs to the operator unless a scenario adopts it.

- **Whole journey.** Run `$C drive pins-crash-safety`. One refusal step, one step per scenario and one scratch check print `PASS`; the scenario count follows `node scripts/lib/pins-crash.mjs --list`. At the time of writing the four scenarios kill 11, 24, 26 and 24 filesystem changes and check 60, 137, 154 and 137 crash cases. Evidence is in `evidence/pins-crash-safety/`, and each scenario file holds the harness command, its exit code and its full JSON report (`crash_points`, `checked_crash_cases`, `failures`).
- **One scenario by hand.** Run `node scripts/lib/pins-crash.mjs --root <dir inside $TMPDIR> --scenario pin-two --verbose`, with `HOME` and `TMPDIR` set under a scratch folder. It lists every case on stderr and prints the report on stdout.
- **Proof.** Quote `evidence/pins-crash-safety/02-crash-pin-two.json` and the scenario file you are asked about.

## Gotchas

- Reading a failure: each line is one case, for example `pin-two: pin dies before change 3: P3 ledger true: alpha is an app link the ledger does not know`. The pin created the links, the process died before its next change, and after recovery the ledger had no record of them. To see the exact filesystem calls, log `name` and the path in the `fsp[name]` wrapper in `scripts/lib/pins-crash.mjs` when `fault.count` is near the failing number, and remove the log before committing.
- Real bug or wrong world? If a failure only happens because the harness assumed something the product never promised, fix the harness and say so. If the product broke a promise above, it is a finding: report it with its line, and do not weaken the property.
- The harness runs in a child process because it replaces the `node:fs` promise functions, and it fails only calls whose path is under its scratch root. It refuses a root outside the run's `TMPDIR`, so it cannot fail a call anywhere else.
- A crash is simulated in-process: every `node:fs` promise call fails from the crash on. File handles already open keep working, which a real dead process could not do. No pins path writes through a handle it opened before the crash point it is checked at.
- Not covered: two processes at once (the lock's job: it is never taken over, the operator removes a stale one); a torn write inside one call (the ledger is written to a temporary file and renamed); folders with hundreds of entries; the CLI's argument handling (`tests/pins.test.ts`).
- A new property is trusted only after it fails on a broken variant of the product. Break the code under test on purpose, for example by commenting out the line in `runPins` that records the intent before the folder is touched, run the journey, and expect `P3 ledger true` failures. Restore the code and expect every case to pass.
- When the covered code changes, read the change against the properties and the world above. A new action needs a scenario in `scripts/lib/pins-crash.mjs`.

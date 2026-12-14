# V3 native harness suite

This is an offline, ten-task suite for comparing native skill use across four arms: no skill source, the native manual shortcut, the native skill library, and native session preload. It makes no model calls and does not execute scripts from task files.

## Prepare a run

From the candidate directory, run:

```sh
node bench/outcomes/v3/run.mjs prepare
```

The command creates a new `comb-v3-*` directory under the system temporary directory. It contains two separate areas:

- `workers/<opaque-id>/` holds only that arm's `input.json`, the unchanged `request.txt`, and its assigned skill fixture when applicable.
- `operator/` holds `plan.json`, the integrity key, and private preload copies. It includes the expected results, task identities, arm order, procedure paths, run IDs and skill hashes. Keep the whole `operator/` directory private; never attach it to a harness session or copy it into a worker directory.

The task order is rotated across cases. Each of the four arms for a case receives the same input and exact prompt. Worker folder names do not identify their arm; use the private plan to map them.

## Use each real harness natively

For every case and arm in the private plan:

1. Start a fresh session in the harness being evaluated. Use the plan's procedure for that arm. Keep the harness's normal skill discovery and calling UX: choose its native shortcut for `manual`, connect the fixture skill directory through its native skill integration for `auto`, or add the specified file as native session context for `preload`. For `none`, leave skill sources disabled.
2. Provide that worker directory's `input.json` and send its `request.txt` unchanged. The suite does not launch a harness, create sessions, or configure a harness on your behalf.
3. Save the harness's actual structured answer as `result.json` in that worker directory. Do not copy the expected answer from `operator/plan.json`. Create each result once and do not overwrite it; the offline tests use exclusive creation, and the grader rejects symlinks and hardlinks.
4. Inspect the harness's own run record to confirm what skill or context reached the session. Record delivery separately with the command below, using the fixture's exact skill SHA-256 revision. The runner stores an operator attestation and evidence reference; it does not inspect or authenticate the harness transcript.

Record delivery after examining the evidence:

```sh
node bench/outcomes/v3/run.mjs prove <run-root> <arm-run-id> <harness-id> <evidence-reference> skill <skill-name> sha256:<skill-sha256>
```

For the `none` arm, record a confirmed absence of skill delivery:

```sh
node bench/outcomes/v3/run.mjs prove <run-root> <arm-run-id> <harness-id> <evidence-reference> none
```

The evidence reference is a short local identifier, such as a session ID or opaque record ID without path separators. Do not put credentials, prompts, transcript contents or private user data in it. A delivery record is written once and cannot be overwritten.

## Grade results

After all intended tasks are complete, run:

```sh
node bench/outcomes/v3/run.mjs grade <run-root>
```

The JSON report counts `passed`, `missing` and `failed` outputs separately. It compares parsed `result.json` objects by deep structural equality, including values, array order, missing keys and extra keys. Each arm also has an independent `delivery` status: `unverified`, `operator_recorded` or `invalid`. A correct result does not prove that the harness delivered a skill, and a delivery record does not make an incorrect result pass.

The grader validates the signed private plan against the current trusted case definitions and current skill file hashes. If the suite or a skill changes after preparation, prepare a new run. Do not edit the plan. It also rejects reused artifacts, symlinks, hardlinks, invalid JSON and result paths outside the prepared workers.

This fixture suite measures only the listed structured outcomes. It does not claim that a harness supports every skill convention, prove general skill-calling reliability, validate real-time UX, or establish that a recorded delivery happened beyond the operator's cited evidence.

## Run the offline checks

```sh
node --test bench/outcomes/v3/run.test.mjs
```

# Offline outcome pilot

This command compares paired native and Comb runs with local, deterministic artifact checks. It calls the existing read-only gateway replay operation for each run when receipt arguments are supplied. It never prompts a model or modifies ranking.

## Input

Create a private JSON manifest beside an `artifacts/` directory. Do not put prompts or artifact contents in the report. Case ids, categories, run ids and optional candidate skill names are local labels. Each task needs exactly one native run and one Comb run, each with a unique run id and artifact path.

```json
{
  "schema": "thehivecomb.outcomes.v1",
  "artifactRoot": "artifacts",
  "tasks": [
    { "id": "invoice-a", "category": "invoice", "check": { "type": "json-required", "keys": ["invoice.number", "totals.gross"] } },
    { "id": "report-a", "category": "report", "candidateSkill": "summarize-report", "check": { "type": "sha256", "expected": "0000000000000000000000000000000000000000000000000000000000000000" } }
  ],
  "runs": [
    { "taskId": "invoice-a", "arm": "native", "runId": "native-invoice-a", "artifact": "invoice-a-native.json" },
    { "taskId": "invoice-a", "arm": "comb", "runId": "comb-invoice-a", "artifact": "invoice-a-comb.json" },
    { "taskId": "report-a", "arm": "native", "runId": "native-report-a", "artifact": "report-a-native.pdf" },
    { "taskId": "report-a", "arm": "comb", "runId": "comb-report-a", "artifact": "report-a-comb.pdf" }
  ]
}
```

`json-required` checks field presence along dotted paths. `sha256` checks exact bytes. A present but invalid JSON result fails the JSON check. Missing, unreadable or out-of-root artifacts are unknown. Symlinks escaping the artifact root are rejected. Reused run ids or artifact paths are rejected.

## Run

```sh
node bench/outcomes/pilot.mjs \
  --manifest /private/path/pilot.json \
  --gateway-dir "$HOME/.theangryskills/gateway" \
  --cli /absolute/path/to/thehivecomb/dist/src/cli.js \
  --harness-id openclaw-0123456789abcdef \
  --workshop-dir /private/path/workshop-drafts
```

Replay must identify a finished run and every activation must match its host, harness, agent, session and run, and precede the finish. Complete revision receipts are shown with their exact revision. Missing, partial, undelivered, mixed-session, late or unavailable receipts cannot support a skill-gap draft. Multiple distinct delivered skills with complete revisions label the run as composed; activation alone never counts as outcome success.

Pair differences are observations, not causal proof. Keep tasks, ordering, models and time budgets fixed when using results to decide. A candidate gap appears only after three distinct cases where the native output passed and the Comb output failed, across at least two categories, with nonempty, complete Comb replay showing the candidate skill was not activated. The optional draft contains local case IDs, aggregate counts and suggested authoring prompts. It requires a human to inspect the cases and decide whether to create a skill.

The draft is never dispatched. For Codex, review it in a relevant conversation using the native `skill-creator` workflow. In OpenClaw, use an available native skill-authoring flow only after reviewing the cases. `/learn comb` is not a registered command, and `/learn` may take immediate action. This pilot neither creates nor shares skills.

Run checks with `node --test bench/outcomes/pilot.test.mjs`.

## Should partial text trigger a load?

After building, run `node bench/outcomes/prefix-replay.mjs` to replay the 81 held-out suite v2 requests at four prefix lengths. The script runs the local vault search with and without the seeded usage history. It reads no live prompts or audio and never loads a skill into a conversation.

| Ranked search | Correct first of 60 | Target in first five of 60 | Leader changed by submit, out of 81 |
| --- | ---: | ---: | ---: |
| Quarter | 8 | 34 | 52 |
| Half | 12 | 37 | 24 |
| Three quarters | 10 | 37 | 10 |
| Full | 12 | 38 | 0 |

At full length, unranked search put 11 targets first and 39 in the first five. Both variants returned a candidate on all 21 requests that needed no skill. Search produces candidates. It cannot decide by itself when to activate a skill. Keep partial input local and wait for submission before routing. This text-prefix replay does not measure live speech recognition, typing latency or end-to-end task success.

See the [four-arm execution suite](v3/README.md) for controlled task grading and the [large-library guide](../../docs/large-preload.md) for optional shortlisting.

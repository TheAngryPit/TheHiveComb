# Does an approved correction survive a fresh session?

This lab tests a narrow intervention. It leaves the host in charge of loading ordinary SKILL.md files. The learning policy runs after the task. No conversation history, second catalogue, new command or reminder is inserted in the model prompt. No test edits an installed skill.

## Native integration points

| Host | Evidence to start from | What Comb can add |
| --- | --- | --- |
| Codex | The installed skill-creator supports creating and updating skills. Upstream [invocation](https://github.com/openai/codex/blob/547196451d6f22f1cca932183b7d549ab3008a1c/codex-rs/ext/skills/src/invocation.rs), [catalogue deltas](https://github.com/openai/codex/blob/547196451d6f22f1cca932183b7d549ab3008a1c/codex-rs/ext/skills/src/catalog_delta.rs) and [turn telemetry](https://github.com/openai/codex/blob/547196451d6f22f1cca932183b7d549ab3008a1c/codex-rs/ext/skills/src/telemetry.rs) are separate concerns. | Give the existing authoring flow a small, scoped regression case after repeated validated corrections. A telemetry record alone cannot certify task success. |
| Claude Code | [Native skills](https://code.claude.com/docs/en/skills), [hooks](https://code.claude.com/docs/en/hooks) and the [creator evaluation loop](https://github.com/anthropics/skills/blob/main/skills/skill-creator/scripts/run_loop.py) support authoring and evaluation. The public creator splits examples into training and test sets. | Supply approved examples and test both invocation and outcome. Treat plugin skills as owned by their publisher. Preserve slash commands and model invocation controls. |
| Hermes | [Skills](https://hermesagent.com/docs/user-guide/features/skills), local tools/skill_usage.py, tools/skill_ledger.py and agent/curator.py track ownership, reuse after patch and reversible mutations. | Reuse native provenance and revision records. Never create a competing automatic curator. |
| OpenClaw | [Skill Workshop](https://docs.openclaw.ai/tools/skill-workshop) supports reviewing related procedures, drafting, patching and undo. The skill_changed hook provides change evidence. Native shell reads in the Codex app-server may be invisible to Workshop. | Join an authorized revision to a verified result. An unobserved read is unknown. Never infer that a skill should be archived from missing events. |

Source inspection does not establish parity across installed versions. Claude Code was checked via the public creator source and an installed plugin manifest validator, without inspecting its proprietary implementation. The Codex source snapshot may differ from the installed CLI.

## Contract

1. Preserve explicit choices and the native picker. A lookup miss calls for a discovery fix. A denied or ambiguous request stays quiet. Scope includes host, agent, skill and revision. One run cannot provide two independent confirmations.
2. Keep the existing execution path. Distinguish tool failure from a bad procedure. An observed load, an ended turn and a successful result are different signals. No learned suggestion is sent during speculative typing or speech. Discard cancelled input and validate again on submit.
3. After the outcome, use only permitted structured evidence. A caller must supply a verified correction identity, ownership and current inventory. A skill-less workflow needs repeated verified successes plus an explicit check for equivalent capabilities. No automatic transcript collection or semantic duplicate detection is implemented.
4. Rehearse a minimal draft in isolation. Check both the changed behavior and preserved behavior. Require an owner decision, compare the targeted revision again and retain rollback history. The in-memory lab simulates this decision. Its owner strings and boolean validation inputs are test fixtures, not a production authority or proof system.
5. Keep skill bodies and extra resources on demand. A native reference requires matching scope and revision. Fall back to the scoped vault when appropriate. Keep the separate management view responsible for explanations, dismissal and rollback.

## Reproduce

After building from the repository root, run the offline checks.

```sh
node bench/evolution/lifecycle.mjs
node --test bench/evolution/*.test.mjs
```

The optional commands below spend Luna subscription turns. Use only a ChatGPT-authenticated Codex installation. They create temporary Codex homes with read-only model workspaces. Only synthetic task data belongs in these trials.

```sh
node bench/evolution/transfer.mjs --run "$HOME/.codex/auth.json"
node bench/evolution/transfer.mjs --create "$HOME/.codex/auth.json"
```

The first command spends eleven turns. Two stale answers generate scripted correction events only if the output exactly matches the old rule. Each follow-up compares the original, a manually edited control and the assisted revision in rotated order. The second command spends two turns after three synthetic prior successes. It exercises a fixture template, duplicate prevention and rollback. Neither mode learns a rule from raw conversation. The correction, draft template, validation examples and approval are supplied by the experiment.

Measure exact answers, including leading zeros. Random codes provide evidence of access to the procedure without relying on tool counts. Record elapsed CLI time and host-reported input plus output tokens. Setup, review time and offline scoring are excluded. Compare successful runs separately and retain failures. Report corrective feedback separately from wrong outputs. Equality with a manually corrected control is evidence of parity on this fixture only.

## Observations

Two independent runs of the revision exercise used Codex CLI 0.177.4 with Luna. Four of four initial answers reproduced the obsolete rule and triggered scripted corrections. The table covers the subsequent fresh sessions. The creation exercise ran once.

| Procedure | Exact answers | Median elapsed | Total input + output tokens |
| --- | ---: | ---: | ---: |
| Original, deliberately stale | 2/6 | 8.080 s | 154,394 |
| Manually revised | 6/6 | 6.940 s | 154,358 |
| Assisted revision | 6/6 | 6.903 s | 154,340 |
| Newly created from a template | 2/2 | 8.376 s | 51,452 |

Both revised arms contained identical instructions. Each passed both repeat cases, both unseen cases and both preservation checks (zero observed regressions in two opportunities per arm). The fresh-session answers demonstrate reuse of the random rule. No human correction frequency was measured. Including the four training turns, 24 turns consumed 617,436 reported tokens including cached input. The timing and token differences between the revised arms are too small to claim a benefit. All three exercises restored the prior ledger state. Replaying creation evidence against the updated inventory yielded zero additional proposals in one attempt.

Prefer verified outcomes over frequency. In the synthetic policy replay, ranking by frequency also selected an unrelated CSV skill. The scoped rule isolated the corrected procedure. Keep this offline until real corrections can be validated independently. Test prospective operator effort, duplicate rate across paraphrases and week-over-week regressions before enabling changes.

## Context budget

Run `node bench/evolution/working-set.mjs` to compare authorized in-memory lookup and a linear scan. Cap discovery at four entries and 500 serialized UTF-8 bytes. Leave the input empty at idle. Pre-roll may warm local indexes only. Recheck authorization and revision at submission and use native delivery first. Keep resources outside context until requested. A host that independently enumerates every skill can still exhaust its own budget. This test excludes host enumeration, cold disk access, plugin activation and actual picker rendering.

In a local smoke run (50 batches of eight queries per size), exact and selective canary lookups returned at most 123 bytes at 100, 1,000, 10,000 and 100,000 entries. Idle output remained zero. At 100,000 entries the index took about 278 ms to build. The 95th percentile of batch-average selective lookup time was about 2.7 microseconds indexed versus 106 ms scanning and tokenizing every entry. This favorable query distribution tests budget isolation. It says little about recall on natural requests. Very common terms may deliberately yield ambiguity.

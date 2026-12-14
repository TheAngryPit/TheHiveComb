# Native skill comparisons

Run from the repository root after installing locked dependencies and running `npm run build`. The offline commands use synthetic tasks. No command in this directory configures a live harness, sends partial prompts to a router or changes production ranking. The two explicit Luna run modes use temporary Codex homes and consume subscription quota.

## Compare discovery runs

```sh
node bench/evolution/compare.mjs /path/to/first-run /path/to/second-run
```

Use raw directories produced by [bench run](../README.md). Keep them private. This report groups by host, version, suite, recorded model and test IDs, prompts and target labels. The most recent record for each arm, task and trial supersedes earlier attempts. Inspect suite revisions, available libraries and host policy separately before drawing conclusions. A target delivered to a host does not establish a correct answer.

The [historical OpenClaw comparison](../skill-trigger-openclaw/README.md) includes native, Vault and Executor with and without matched hints. Compare their common eligible targets as well as overall coverage. The [Claude comparison](../skill-trigger/README.md) separates hosted and emulated Executor. Those published aggregates lack individual rows and cannot be pooled with new trials. The current CLI permits the real Executor adapter only on Claude Code with matching skills and restricted tools. Keep unsupported arms unavailable. A missing result is never a loss.

## Compare task outcomes

```sh
node bench/evolution/luna.mjs
node --test bench/evolution/*.test.mjs
```

The first command previews the four main conditions. For an authorized live run use a trusted checkout, the installed Codex CLI and a ChatGPT login. Run only on a disposable account or machine suitable for model tool access. Temporary homes separate settings and work directories but the read-only sandbox does not prevent reading unrelated accessible files. Auth is copied into each private temporary home. An interrupted process can leave temporary files. Do not publish auth, raw transcripts or private run directories.

```sh
umask 077
out=$(mktemp -d)
node bench/evolution/luna.mjs --run "$HOME/.codex/auth.json" > "$out/main.jsonl"
node bench/evolution/luna.mjs --run-index "$HOME/.codex/auth.json" > "$out/index.jsonl"
node bench/evolution/results.mjs "$out/main.jsonl" "$out/index.jsonl"
```

Append case IDs after the auth file to restrict either run. Each of ten [V3 tasks](../outcomes/v3/README.md) rotates through no fixture library, an explicit dollar-name prefix, automatic native discovery and the Comb gateway without hooks. The optional fifth comparison adds the native index. The manual and native conditions see the same ten skills. The manual prefix exercises textual invocation only. The CLI can inject skills outside visible tool output, so a missing observed body does not establish missing delivery. The no-library condition may retain bundled host capabilities.

Each run requests GPT-6 Luna with a fresh home. The shared prompt asks for the contents of result.json in the final answer because the sandbox is read-only. This differs from the original V3 file protocol. Exact parsed JSON determines correctness. Count visible full-body matches separately. A gain or loss counts a paired change relative to automatic native discovery. Timing covers CLI execution including host startup, excluding setup and grading. Token counts are host-reported input plus output without separately adding cached input. These numbers do not estimate billing. Report failures and missing rows. One pass is exploratory. Repeat in isolation with balanced order and independent tasks before claiming a performance advantage.

## Offline experiments

```sh
node bench/evolution/preroll.mjs
node bench/evolution/learning.mjs
node bench/evolution/scale.mjs
```

- Pre-roll simulates edits, partial speech recognition, corrections and cancellations. Timing reflects local search and an assumed typing rate. No microphone, real composer or remote routing is involved.
- Learning replays development history against held-out prompts at five points over 30 simulated days. Target names may overlap. The revision filter is a hypothetical alternative. It does not create skills or measure live learning.
- Scale repeats V2 descriptions with unique variant names to stress ambiguity. At ten skills only present targets count. Above 200 the production opt-in shortlist can abstain on a cutoff tie. The shadow variant drops the entire tied group and keeps stronger matches. Both operate only on metadata. Candidate presence on a negative query measures exposure to the selector, not false activation. Dollar-name checks here only probe lexical retrieval and do not exercise native shortcuts.

## Interpreting context loss

Codex can emit a skill context budget warning inside a completed turn. The discovery report counts these messages from each available Codex transcript. The Luna runner captures the same flag in memory before discarding the transcript. A missing transcript, an incomplete stream or an earlier Luna record without this flag yields unknown. Counts include affected trials because losing skill visibility matters to users. Absence of a warning does not prove a particular skill was visible. Treat runs with warnings or missing evidence as diagnostic when comparing routing under equal visibility.

## Does the model receive the instructions?

After building, run `node bench/evolution/pressure.mjs --run "$HOME/.codex/auth.json"` to spend eight Luna subscription turns on a synthetic 353-skill library. With no arguments the command only prints help. Keep the output private.

The target sorts last. Its verification code appears in the skill body only. One prompt names the target and one describes the task. The four configurations are native Codex, Comb with a vault and router, native with a generated AGENTS.md index, and Comb with the same skills also installed natively. Both Comb configurations use MCP without a trusted prompt hook. The last configuration measures coexistence. A correct answer there can come from either route.

A correct code demonstrates access to the answer. A tool output containing it is separate evidence. A budget warning alone cannot identify the omitted skills. The probe does not exercise the interactive picker or a live OpenClaw session. Compare matched prompts, record incomplete runs, and repeat with balanced ordering before drawing speed conclusions.

The scale replay includes 353, 1,000 and 5,000 entries. The stricter experimental selector retains candidates above the cutoff tie only if at least three distinct query terms match their metadata. All task prompts are measured. At 5,000 entries the separate lexical name check samples 128 evenly spaced entries. Actual shortcut routing bypasses that lexical ranking.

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

## Can one local suggestion replace a full index?

Run `node bench/evolution/clue.mjs` after building for the offline check. Review wrong selections and suggestions on tasks needing no skill alongside correct picks and abstentions. The shipped tasks have informed development, so use fresh tasks before making claims about generalization.

`node bench/evolution/pressure.mjs --compare-clue "$HOME/.codex/auth.json"` spends nine Luna subscription turns. It rotates the order of three configurations over three rounds. Each turn gets an independent random answer. All prompts describe the same task without naming a skill.

| Configuration | What the model gets |
| --- | --- |
| comb-with-native | Native skills and the Comb vault |
| native-index | Native skills and all skill names and descriptions |
| comb-with-clue | Native skills, Comb and at most one locally selected name |

The experiment supplies the suggestion through a disposable Codex home. This approximates a prompt hook after submission. It cannot establish that a real hook ran or that the skill was absent from the model-visible list. The byte count measures benchmark guidance only. The CLI timing excludes setup. A faster wrong answer is still a failure. Compare timing on correct runs and report the denominator.

The archive decoys are deliberately repetitive. An exact phrase in one description makes the harbour task unusually easy for lexical retrieval. The broader offline check tests whether that assumption survives less distinctive metadata. No changes are made to a user's live instructions, catalogue, shortcut handling or ranking.

For a second, independent nine-turn comparison, substitute `--compare-path` for `--compare-clue`. This replaces the unassisted Comb arm with `comb-native-path`. It presents the same local selection as a path to the native copy of SKILL.md. The path is derived from the synthetic skill directory inside a fresh Codex home. This arm assumes that a current native copy exists and is visible to the agent. Never infer that from a matching folder name in a real installation.

The experimental selector compares distinct terms in the request with visible names and descriptions. It requires three matches and a lead of two over the next candidate. It declines ties, duplicate names, explicit shortcuts and some negative requests. The English and Portuguese checks are heuristics. The larger offline catalogues deliberately repeat descriptions, so the selector may abstain on every task. An abstention does not prove a task is impossible.

## Native skill lifecycle

See [the lifecycle lab](lifecycle.md) for a local policy replay, approval and rollback checks, and optional fresh-session transfer trials.

## Diagnose selection errors

After building, run `node bench/evolution/diagnosis.mjs`. Compare V1 requests against both catalogues before changing the requests. Search uses the whole prompt as input to OwnerVault.search, which takes up to 16 filtered words. It measures candidate availability. A negative query with candidates is not an activation. The separate clue replay measures a single unsolicited suggestion or abstention. Each miss records the first blocking condition. Removing “Not for” clauses is an offline diagnostic only.

Neither replay invokes a model, measures end-to-end task success or tests the native picker. Keep exact-name loading, ranking, activation and task outcomes separate. The 353-entry harbour exercise repeats one task with a distinct target among unrelated decoys. The scale replay repeats descriptions and deliberately creates ties.

## Routing baseline and next comparison (2026-12-15)

Use `node --test bench/evolution/jev-reference.test.mjs` after building. Keep lexical discovery, advisory ranking, Jev selection, hook delivery and completed tasks separate. The 51/60 advisory result used no Jev. It cannot establish a regression in the v4 selector.

The public V2 repeat used all 80 descriptions and one hosted call per request. Jev 1.14.0 returned 60/60 targets and 21/21 abstentions. All decisions agreed with December 10. Median elapsed time was 284 ms versus 227 ms historically. This repeat used the same test split, so it provides no new generalization evidence. Historical logs allow replay of the winning score and fit gate only. The new response fixture retains both distributions for full decision replay.

Next compare identical public tasks through the actual host hooks, measuring delivery, completion, latency and tokens separately. Check a larger library for shortlist misses before suggesting rollout. Preserve native shortcuts and the operator's data boundaries. The public repeat grants no permission to forward private prompts.

## OpenClaw benchmark continuity

Follow the [benchmark protocol](protocol.md) for frozen baselines, live delivery, evidence checks and performance claims.

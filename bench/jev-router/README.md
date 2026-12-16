# Jev-only skill router

Question: if the comb routes a request to a skill with TypeSafe Jev plus code only (no agent turn), how often is the pick right? If it is near-perfect, the comb can hand the agent the skill before the turn starts.

Suite: `bench/suite/v2` (80 skills, 30 lookalike twins). Dev split: 41 tasks (30 with a target, 11 null). Test split: 81 tasks (60 with a target, 21 null). No LLM agent turn is used anywhere. All calls go to TypeSafe `jev-latest` (resolved as `jev-1.14.0`).

## Results

Right = chosen skill equals the target. Null-correct = no skill chosen on a null task. Wrong = a skill chosen that is not the target, or any skill chosen on a null task. Missed = no skill chosen on a target task. Latency is wall clock per decision, tasks run one at a time.

| Router | Split | Right | Null-correct | Wrong | Missed | p50 ms | p95 ms | Jev calls per decision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline (shipped `chooseSkill`) | dev | 27/30 (90.0%) | 11/11 | 1 | 2 | 298 | 354 | 2.71 |
| v4 (final) | dev | 29/30 (96.7%) | 11/11 | 0 | 1 | 229 | 306 | 1 |
| baseline (shipped `chooseSkill`) | test | 51/60 (85.0%) | 21/21 | 0 | 9 | 310 | 366 | 2.68 |
| v4 (final) | test | 60/60 (100%) | 21/21 | 0 | 0 | 227 | 273 | 1 |

Test was run once per router, after v4 was chosen on dev. Nothing was tuned on test.

Dev and test disagree in v4's favour: test is cleaner than dev. The one dev miss (d11) is a real twin pair, `fix-timezone-bugs` against `reconcile-two-datasets`, and test has no pair that confusable. Do not read 60/60 as "100% in production". The Wilson 95% lower bound for 60/60 is 94.0%.

The baseline's 9 test misses are all gate decisions. In every one the shipped Choice had the right skill on top at p >= 0.985, and the `is_task`, `prose` or `no_skill_needed` gate then went quiet. The baseline's one dev wrong pick (d11) is the same twin pair, hinted as a "close rival".

## Variants (dev only)

All Jev questions for a task go in one request. Order bias is handled by asking the Choice in both option orders and averaging. Decision rule, identical for every variant and not fitted to cases: `any_fits` Noul < 0.3 gives null, 0.3 to 0.7 is undecided and gives null, then the averaged Choice top probability must be >= 0.7, otherwise null. The thresholds are the documented defaults (0.7 yes, 0.3 no).

| Variant | What changes | Right | Null-correct | Wrong | Missed | p50 / p95 ms |
| --- | --- | --- | --- | --- | --- | --- |
| baseline | shipped `chooseSkill`: gates, triage, rerank, 3 requests | 27/30 | 11/11 | 1 | 2 | 298 / 354 |
| v1 | BM25 top-10 as Choice options, any-fits Noul | 24/30 | 11/11 | 0 | 6 | 143 / 213 |
| v2 | all 80 skills as options, any-fits Noul | 29/30 | 11/11 | 0 | 1 | 210 / 240 |
| v3 | v2 plus one fits Noul per skill (83 questions, one request) | 28/30 | 11/11 | 0 | 2 | 250 / 289 |
| v4 | v2 with each description split in code into `does`, `use_when`, `not_for` | 29/30 | 11/11 | 0 | 1 | 229 / 306 |
| v5 | v4 plus one fits Noul per skill | 29/30 | 11/11 | 0 | 1 | 282 / 326 |

Why v4 and not v2: both score 29/30 and 11/11 on dev, so the dev score does not separate them. v4 was picked because the TypeSafe skill recommends structured criteria when options are confusable, and the library has 30 twins whose `not_for` clause carries the difference. In v4 the d11 pick is 0.605 against 0.375 with both orders agreeing. In v2 the orders disagree (0.53 against 0.455). Dev stopped improving after v2. Five variants were run.

Retrieval note: top-k lexical retrieval cannot reach near-perfect on this suite. On dev, recall@10 of the target is 25/30 for both the shipped `OwnerVault.search` and the BM25 here, and 4 targets are never retrieved by either (d04, d13, d24, d35). Run `bun bench/jev-router/retrieval.mjs dev` for the full table. That caps v1, so v2 to v5 give Jev all 80 skills (about 6k tokens, well inside the 64k request limit). The shipped `chooseSkill` also sends the whole library to Jev, so retrieval narrowing is not part of the baseline.

## Calibration (v4, dev)

Router choice here is `raw_pick` (the averaged Choice top option). Null tasks and wrong picks count as wrong.

Without the any-fits gate, p_pick alone is not safe, because the Choice always picks something:

| p_pick band | n | right | right rate | null tasks in band |
| --- | ---: | ---: | ---: | ---: |
| 0.00-0.50 | 8 | 0 | 0.0% | 8 |
| 0.50-0.70 | 1 | 1 | 100.0% | 0 |
| 0.70-0.90 | 0 | 0 | - | 0 |
| 0.90-0.95 | 2 | 1 | 50.0% | 1 |
| 0.95-0.99 | 5 | 3 | 60.0% | 2 |
| 0.99-1.00 | 25 | 25 | 100.0% | 0 |

p_pick alone reaches 90% right at p_pick >= 0.605 (30 of 33) and 95% right at p_pick >= 0.965 (28 of 29, 93.3% of target tasks preloaded correctly). Wilson 95% lower bounds are 76.4% and 82.8%.

With the any-fits gate applied first (p_fit >= 0.7, the decision the router actually makes), every preload on dev is right:

| p_pick band (p_fit >= 0.7 only) | n | right | right rate |
| --- | ---: | ---: | ---: |
| 0.50-0.70 | 1 | 1 | 100.0% |
| 0.90-0.95 | 1 | 1 | 100.0% |
| 0.95-0.99 | 3 | 3 | 100.0% |
| 0.99-1.00 | 25 | 25 | 100.0% |

So on dev, a preload rule of "p_fit >= 0.7 and p_pick >= 0.7" is right 29 of 29, and the 90% and 95% thresholds both sit at the gate itself. The honest limit is sample size: 30 gated decisions give a Wilson 95% lower bound of 88.6%. The test split, used only as a check, gives 60 of 60 gated decisions right with the lowest p_pick at 0.92 (lower bound 94.0%). Pooled that is 90 of 90 (lower bound about 95.9%). Treat 0.7 on both p_fit and p_pick as the preload threshold, and treat p_pick >= 0.95 with the gate as the conservative setting. Test ungated validation matches the dev read on p_pick alone: 90% right at p_pick >= 0.94 and 95% right at p_pick >= 0.975.

Regenerate with `calibrate.mjs` (commands below).

## Budget and key

Total Jev calls: 614 against a cap of 3000 (enforced at 2900 in code). Dev: 316 (baseline 111, v1 to v5 41 each). Test: 298 (baseline 217, v4 81). Every HTTP attempt counts. Each v1 to v5 run used exactly one call per task, so no retries happened there. The ledger is `runs/ledger.jsonl`. The key file is read at call time by `lib.mjs` through `src/gateway/hint.ts` and requires private file mode. It is never printed, logged or copied.

## Files

- `lib.mjs` suite loading, Jev client with budget ledger, BM25, percentile.
- `variants.mjs` question builders and decision rule for v1 to v5, and the baseline wrapper.
- `run.mjs` runs a router over a split and writes one JSON line per task to `runs/<router>.<split>.jsonl`. Fields: `chosen`, `correct`, `signals` (Jev probabilities), `jev_calls`, `ms`, `why`.
- `summarize.mjs`, `calibrate.mjs`, `retrieval.mjs` reports.
- `runs/*.first-payload.json` the exact request payload of the first task of each run (v1 to v5 and v4 on test). For the baseline it is the first of its three requests. Any other task's payload is rebuilt with `--dry=1`.

## Rerun

Run from the repo root. Run `npm run build` first. Use a fresh tag for each run, including dry runs. Existing artifacts are protected. Needs bun and the key file at `/Users/vitorcepedalopes/.theangryskills/typesafe.key` (override with `TYPESAFE_KEY_FILE`).

```
bun bench/jev-router/retrieval.mjs dev
bun bench/jev-router/run.mjs --tag=repeat1 --router=baseline --split=dev
bun bench/jev-router/run.mjs --tag=repeat1 --router=v1 --split=dev   # also v2, v3, v4, v5
bun bench/jev-router/summarize.mjs bench/jev-router/runs/baseline.dev.jsonl bench/jev-router/runs/v4.dev.jsonl
bun bench/jev-router/calibrate.mjs bench/jev-router/runs/v4.dev.jsonl p_pick
bun bench/jev-router/calibrate.mjs bench/jev-router/runs/v4.dev.jsonl gated:p_pick
# test split, once, after the variant is chosen on dev:
FINAL_TEST=1 bun bench/jev-router/run.mjs --tag=repeat1 --router=baseline --split=test
FINAL_TEST=1 bun bench/jev-router/run.mjs --tag=repeat1 --router=v4 --split=test
# payload only, no API call:
bun bench/jev-router/run.mjs --router=v4 --split=dev --dry=1 --only=d01 --tag=dry
```

Flags: `--only=d01,d02` limits tasks, `--tag=x` adds a suffix to the output file, `--verbose=1` prints one line per task. `JEV_BUDGET_CAP` changes the call cap (default 2900).

## Not verified

- The suite is small (30 and 60 target tasks). A single task moves dev by 3.3 points.
- The author read the whole `answer-key.md`, test rows included, before building the router. The question text and decision rule are generic (no skill or task names, thresholds are the documented defaults), but this is a bias risk that only a fresh suite removes.
- Latency was measured sequentially from one machine on 2026-12-10 against the live API. Not a load test, and the p50 gap between routers is mostly request count.
- Preloading was not run end to end with an agent. Whether handing over the skill early improves the agent's result is untested here.
- Real traffic has request styles the suite does not: multi-turn context, pasted logs, requests naming a skill. Only single-prompt tasks were measured.

## Local history experiment, 2026-12-15

Run `node bench/jev-router/history.mjs` after building, with Node 26, optional @huggingface/transformers 3.8.1 on NODE_PATH and Xenova/bge-small-en-v1.5 q8 already in its local cache. No model downloads or hosted calls. The experiment uses one public scope and an ephemeral SQLite database. Never point it at private traffic.

- New requests use only 41 historical dev decisions for similarity. A logistic regression fits the correctness of the best description using its similarity and lead on dev labels. A score of 0.95 is experimental. It admitted 11/81 and made six errors. The estimated time adds recorded Jev latency for the other 70. This is a rejected offline simulation.
- Exact repeats use all 81 recorded decisions after scoring the new requests. The measurement includes request construction, hashing and in-memory lookup. It excludes gateway, permissions, hook delivery and fallback. An abstention can still lead to a separate hint.
- The 60 English reformulations correspond to positive test cases already in history. Description ranking alone got 52/60, nearest history 35/60 and combined ranking 54/60. Top five stayed at 59/60. On the original 60 positives, combined top five reached only 46/60. Never narrow Jev to those five by default.
- The combined score adds half the amount by which the closest past decision for that skill exceeds cosine 0.6. A score over 0.75 with lead over 0.05 wrongly accepted 26/60 synthetic explanation-only controls. Controls share a template. These findings are exploratory, including reuse of a familiar test split.

### Plan and rollout criteria

Keep v4 unchanged. For exact reuse isolate owner, host, tenant, permission scope, credential identity, catalogue revision, prompt, model version and rubric. Recheck access, session delivery and current body. Expire records, invalidate corrections immediately and never treat a prediction as confirmed success. A hashed prompt is still sensitive. Persistent history needs an operator decision.

For similar requests test a single Jev call with existing choices and fit plus an independent question about whether the same procedure applies to this request. Compare against unchanged v4, preserve abstention, and measure additional latency. Do not send history or vectors upstream. See [parallel questions](https://docs.typesafe.ai/cookbooks/parallel_questions.md) and [speculative questions](https://docs.typesafe.ai/patterns/fan-out.md).

Train a small multilingual query and skill pair scorer with separate applicability output on public or authorized verified completions, explicit corrections and hard negatives. Use Jev predictions for evaluation only pending training rights. Split by workflow family and time before generating paraphrases. Freeze thresholds on calibration data. Test new skills, PT and EN, twins, negation, revoked access, and no-skill requests. Compare local retrieval, reranking and fallback against v4 at equal error and abstention rates. Report local coverage, p50/p95 including fallback, cold start, cost, corrections and task completion. Require median under 28.4 ms on representative traffic before claiming 10x.

## Bounded speculative fan-out

The experimental `fanout` router in run.mjs keeps all v4 choices. BM25 finds similar public dev prompts and selects up to two distinct eligible past picks. One evaluation includes the three original questions, an intent check and up to two procedure checks. No retries. Only the local shadow report compares agreement. Historical prompts stay local. The shadow checks have no authority over delivery. Run `node --test bench/evolution/jev-*.test.mjs` offline after building.

The dev comparison already tried 83 questions (v5) versus three (v4). Both scored 29/30 and 11/11, with median 282 versus 229 ms. The bounded variant generated 484 questions across 81 simulated requests. Its history candidates covered 19/60 targets. Recorded v4 responses test wiring only. Fresh answers, latency and cost require a separately budgeted run.

Next compare [Kev](https://github.com/jaredpalmer/kev), StartLux-0.8B and Laya locally. The [Apple Silicon comparison](https://github.com/tak-bro/local-jev-bench) uses different workloads. Reject silent truncation of 80 choices. Measure both orders, fit, cold and warm latency, calibration, PT/EN and corrections. Keep the existing Jev decision path until a challenger passes.

## Local provider acceptance

Local routing must match or exceed Jev quality independently. Run `node bench/jev-router/parity.mjs bench/jev-router/runs/v4.test.repeat-20261215.responses.jsonl` after building to check the reference. Supply a candidate JSONL with id, model, ms, a and b (both full probability maps) and fit (Noul probability). V2 requires 60/60 targets and 21/21 abstentions. Incomplete results fail. The checker scores supplied data only. It cannot certify provenance or offline operation.

Before promotion, verify the local provider in isolation with outbound access blocked, including cold start, timeouts, 80 options in both orders, PT/EN unseen requests, explicit corrections and larger catalogues. Compare errors, abstentions, calibration and completed tasks against Jev on paired inputs. Keep a separate hybrid score. Never silently forward local-only traffic to a hosted fallback. No provider has qualified yet.

## Cloud priority, 2026-12-15

Keep hosted Jev as the primary route and maintain optional local compatibility. No automatic local downloads. Local candidates must match quality and be lightweight enough for everyday hardware. Measure latency, memory and sustained compute with the actual 80-skill workload. Never compare a third-party short-input timing directly with this suite. The 10.1–36.7 ms Laya range at https://github.com/tak-bro/local-jev-bench excludes long typed decisions. Laya rejected our full state. The hosted median was 284 ms. No tested local alternative qualified.

## Time to OpenClaw hook delivery

After building, run `node bench/jev-router/delivery.mjs` in a standalone process. A disposable gateway and the plugin's before_prompt_build hook run against 80 public skills. The isolated fixture intercepts the outbound model call using recorded v4 answers. The benchmark checks the full SKILL.md in prependContext, with a unique session per target. Each mode gets a fresh gateway and 60 positive cases. Refresh forces a scan on each request. Warm allows the usual one-second snapshot reuse, including its initial scan. This measures plugin and gateway work, including replay overhead. It excludes cloud latency, host scheduling, negative fallback and agent inference.

Mini, three runs per version, median of run medians in ms. Serial refresh 14.89, batched refresh 7.61. Warm 1.68 and 1.76. The production change keeps the one-second refresh policy and processes up to eight folders concurrently in sorted batches.

The experimental compactRequest keeps descriptions in state and uses names for both choice lists. The 81 public request bodies total 2,550,968 UTF-8 bytes versus 5,678,216 originally. This is a byte comparison only. Keep the v4 payload in production pending a paired cloud comparison on latency, accuracy, abstention and actual delivery. Track fallback trips separately. Do not send private history or spend API budget in offline tests.

## Paired cloud results, 2026-12-15

The compact variant is now optional via `preload --action set --compact`. Both arms used Jev 1.14.0, the public V2 test split and 80 skills. Each task ran once per arm, alternating which ran first. All 162 hosted requests completed. Both scored 60/60 targets and 21/21 abstentions. The compact arm won 77/81 cloud comparisons and 60/60 positive hook comparisons.

| Median / p95, milliseconds | v4 | Compact |
| --- | ---: | ---: |
| Studio to TypeSafe including response parsing, 81 cases | 246 / 341 | 184 / 214 |
| Mini hook to returned context, 60 positives | 259 / 359 | 197 / 227 |

The isolated OpenClaw plugin and gateway used a persistent SSH test bridge to the Studio, where the model request was built from public templates. The bridge adds latency. The hook received the full expected file for all 60 positives in each arm. Additional fallback evaluations were blocked to enforce the call cap. The abstention result covers the selector only. These times exclude the agent's own scheduling and generation. No pre-roll was measured. The paired run preceded integration, then both recorded arms were replayed against the integrated request builder. No production gateway was changed.

Use `node bench/jev-router/paired-report.mjs PATH_TO_PAIRED_JSONL` to check the saved rows. The paired file follows V2 task order, alternating the first arm starting with v4. Each row extends the parity input with arm, bytes, hookMs and delivered.

## Incremental branch experiment

Run after building, with no network or model downloads.

- `node bench/jev-router/branches-bench.mjs` compares a category tree, local BM25, direct metadata and overlapping category/keyword branches. BM25 includes public skill excerpts. The branch index uses only names, descriptions and existing category assignments.
- `node bench/jev-router/progressive.mjs` measures request bytes, pre-roll changes and synthetic scale. `node --test bench/evolution/jev-branches.test.mjs` checks overlapping paths, replacement, deletion, view boundaries and preservation of options and exclusions.

One ephemeral index serves one authorized view. Feed it a full visible snapshot with sync or individual changes with update and remove. Sync compares each item but retokenizes only changed entries. Discard the index if the view is ambiguous. A production integration would need to construct and update each view outside the prompt path. The current gateway does not call this experiment.

On V2, one category retained 36/60 targets. Three categories plus five BM25 results retained 59/60 at a mean 45.9 options. Direct BM25 reached 59/60 with 30 options and missed a different case. Expanding overlapping paths alone reached 54/60 at 30. A strict branch filter is unsuitable.

The progressive candidate retains every choice and its explicit not_for field. Up to 15 direct matches and additional branch matches receive detailed descriptions, capped at 20. Other entries lose use_when and may have a shorter does. Of 60 V2 targets, 55 retained full descriptions and five retained summaries. Total request size fell from 2,550,968 to 1,796,117 bytes. This does not establish model accuracy, latency or token cost. Keep compact as the reference until a paired test passes.

In simulated composer events, 66/69 submitted queries changed their detailed set after the last partial text. Prepare locally and recompute on submission. No partial prompts go to Jev. At 10,000 synthetic variants all 60 target queries tied at the 200-option boundary. The timing measures in-memory ranking only. This experiment neither increases the vault admission limit nor solves ambiguous large catalogues.

### Paired public V2 check, 2026-12-15

Run paired-report.mjs with the paired JSONL path followed by --progressive for compact versus progressive. The default still compares v4 versus compact. See runs/progressive-20261215.json for aggregates. One alternating-order pass on Jev 1.14.0 delivered 60/60 expected bodies and stayed quiet on 21/21 controls in both arms. Cloud p50 across 81 went from 188.8 to 171.3 ms. Positive isolated OpenClaw hook p50 fell from 199.7 to 181.9 ms and p95 from 300.4 to 219.3 ms. Progressive won 42/60 positive hook pairs. Timing includes SSH and excludes precomputed detail selection. Request bytes are not billed tokens.

Advance progressive to an opt-in trial with final-text ranking inside the timer and fresh unseen workflows before changing defaults. Keep compact as fallback and never trim candidates solely by category. Production and large-vault parity remain open.

### Exact reuse replay

Run node bench/jev-router/replay.mjs ../branch-pair.jsonl with the original paired recording after build. In the original experiment the isolated plugin and loopback gateway sent full requests to a local test double. In that experiment, on misses it ranks final text, serializes progressive requests, checks byte count and replays recorded answers by task ID. Matching length does not establish payload identity. Only verified positive deliveries prime the test cache. Repeat each case immediately with a distinct session. Assert the full expected body or silence on both passes.

On 2026-12-15 local miss overhead was 2.15 ms median and 4.18 ms p95 without cloud time. Exact repeats were 1.84 ms median and 3.04 ms p95 with 60/60 under 20 ms. Fixed order, hot process and identical public inputs. No estimate of organic hit rate or live miss latency. Next require independent unseen workflows, measured repeat frequency and real invalidation signals for authorization, catalog, corrections and model changes before production reuse. No semantic reuse or persistent prompt storage.

### Similarity and additional detail, offline

Run history-bench.mjs and fusion.mjs with Node after building. Thirty public dev positives simulate confirmed examples. On 81 V2 test requests, weighted lexical overlap at 0.1 would reuse 63 decisions with 51 errors. At 0.8 it would reuse none, yet accept all 30 synthetic cancellations appended to known prompts. Adding a history detail produced 35 additions and recovered zero missed descriptions. Reject that shortcut. Keep explicit corrections authoritative and test history for prefetch only.

With the same 20-detail ceiling BM25 and reciprocal rank fusion each cover 57/60 V2 and 28/29 V1 versus 55/60 and 27/29 originally. Taking the union covers 58/60 and 28/29 at up to 40 details and 1,907,599 V2 bytes. Preserve the existing progressive reference pending unseen validation. These are detail coverage measurements only. No new cloud calls or gateway changes.

### Local preparation and Portuguese retrieval

Run drafts.mjs and pt-probe.mjs after building. Eight bilingual examples and eight further Portuguese examples were authored during development, including the second set after writing the glossary. Treat them as exploratory, not blind. At half text, history improved English top-five coverage 7 to 8 but Portuguese stayed at 2. Optional Portuguese terms lifted that 2 to 7. Full Portuguese top-five coverage rose from 2 to 8 and 1 to 8 on the two sets. All 60 English V2 positive queries remained unchanged. No claim about final decisions or cancellations.

Prepare creates descriptions per visible revision and ranks final text locally. With expansion off, 113 inputs (including cancellation suffixes) serialized identically in both paths. Ten timed iterations per input gave 0.083 vs 0.049 ms median excluding build, network and gateway. No draft hooks installed. Test independent multilingual phrases, misleading overlaps and real permission invalidation before rollout. Keep history out of the decision path.

### Live access checks during local replay

The gateway now rechecks enrollment and scope after waiting for the model. In isolated hold-and-release tests both hints and preloads rejected revocation and narrowed scope without activation. Unchanged controls delivered normally. This covers enrollment and harness scope, not arbitrary skill file changes or an atomic transaction with the registry. A future prepared catalog must still track the effective agent view and catalog generation.

One post-change replay with recorded V2 responses measured repeat p50 3.23 ms and p95 12.17 ms with 59/60 under 20 ms. This is not a controlled estimate of the cost of revalidation. Independent Portuguese evaluation remains open. No suitable labeled Portuguese set was identified in the earlier benchmark suites.

### Pending skill edits

Gateway hints now compare referenced skill handles against the admitted view and check SKILL.md bytes and the resolved directory before delivery. A mismatch suppresses the response and a detected disk change expires the vault scan. Editing and removing SKILL.md while the isolated model waited failed four controls before this change and passed afterward. This check covers referenced skills, not resource-only changes or an atomic snapshot of every vault file.

### Integrated replay

The current replay.mjs enables progressive and reuse on disposable gateways. The model double compares state and both choice lists with the experimental implementation and serves recorded answers. Exact positive repeats must bypass the model. Neutral requests are evaluated afresh. Run after building with the original paired recording as the first argument. The timing excludes network inference and does not establish a real-world hit rate.

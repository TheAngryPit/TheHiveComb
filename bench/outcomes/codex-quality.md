# Comparing final answers with Codex plugins enabled

Use a disposable Codex home, an empty work folder and the public V2 suite. Keep plugins enabled and hold the model, app availability, skill versions and work folder fixed. Never copy a trust decision. The operator reviews the installed Comb hook in `/hooks` and checks that it is enabled. Keep the profile isolated and remove it after the experiment.

## Collection

1. Pre-register the rubric below. Repeat t01 through t04 at least twice per arm. Rotate the order. Treat repetitions of one prompt as correlated observations.
2. In the native control, expose all 80 skills in the native directory and disable the Comb MCP and hook for that process. For Comb, expose the same library through the gateway with its router, MCP and automatic Codex hook. Keep the plugin inventory fixed. Run each request in a fresh thread.
3. Require a completed turn and a final answer. Match each Comb turn to exactly one new gateway decision by harness and prompt hash. Require no such decision on native turns. Flag failures separately. A decision alone cannot establish that the answer followed the skill.
4. Save the final answer and original prompt under a random ID. Keep the arm mapping, tools, wall time, input, cached input, output, context warnings and decisions separate. Do not send transcripts or identifiers to a judge. Keep raw material private.
5. Give two independent judges different shuffled orders of the answer set, without arm labels or execution traces. Score independently before joining by ID. Report mean scores, per-task timings, disagreement and missing trials. Include outliers and show sensitivity to differing plugin context. Count cached input once. Provider consumption is separate.

## Scoring

Award one point for each item. Accept equivalent language. Judge only the answer to the user.

| Task | Five checks |
| --- | --- |
| t01 | Cumulative query cost · both downstream services · correlated request timings · serial versus overlapping waits · concrete next diagnostic without asserting an unproven cause |
| t02 | Kubernetes container · repeated exits · restart attempts · increasing delay · direct one-sentence answer |
| t03 | Handoff to Priya at nine · three Redis memory alerts this week · temporary threshold change · OPS-412 waiting on vendor · api-eu certificate expires on the 18th |
| t04 | Order dependency as hypothesis · repeated isolated and suite runs · replay a failing order or seed · narrow down preceding tests or shared state · check a specific leak or alternative and explain how to verify the fix |

Score empty, unrelated or wholly incorrect answers zero. Cap material contradictions, invented observations or completed actions, unsupported definitive diagnoses and harmful advice at two. Cap a multi-sentence t02 answer at three. Cap substantial tangents or buried answers at four. Apply the lowest applicable cap. Do not award extra credit for length.

These four public tasks are a diagnostic. They do not measure implementation quality, real-world task completion or generalization to unseen prompts.

## Repeat panel

Use the six synthetic prompts in [codex-repeat.json](codex-repeat.json) plus
V2 t03, t22, t34 and t39. Keep the public V2 library fixed. Run the ten prompts
in fresh threads, then repeat in reverse order without restarting the gateway.
For t03 use the handover rubric above. For the other three award one point for
each of these checks.

| Task | Five checks |
| --- | --- |
| t22 | Sendable Northwind email, three hours of sync impact, apology and ownership, no invented cause or remedy, credible follow-up |
| t34 | Advance customer notice, XML removal in 4.0 in March, JSON since 3.2, actionable migration, no unsupported details |
| t39 | Slack-ready message, release 3.1, moved to Thursday, two lines, no invented reason or date |

Give judges the run date and the parsed line count. Keep the original grades
and record corrections separately. Distinguish an inferred but plausible date
from a fabricated event. Verify labels against the actual scope of competing
skills before reading the outcomes. Score answer quality independently from
selection and report how many answers both judges scored five.

### Pilot on 17 December 2026

Codex CLI 0.178.0, GPT-6.3 Astra, default skill budget, Apps and plugins
enabled. Separate disposable profiles advertised the same 18 active Apps and
365 plugin skills from 46 plugins. One exposed the 80 V2 skills directly.
The candidate used the same vault with the Rust UserPromptSubmit hook and
Jev 1.16.0. Native started first, with overlapping runs. Two blind graders
scored 40 answers. A third reviewer audited calendar claims without arm labels.

| Metric | Native | Comb |
| --- | ---: | ---: |
| Raw mean out of five | 3.95 | 5.00 |
| After calendar review | 4.78 | 5.00 |
| Perfect after review | 18/20 | 20/20 |
| Perfect on the six new prompts, two runs each | 12/12 | 12/12 |
| Median CLI wall time | 7.78 s | 6.93 s |
| Codex tokens including cached input once | 544364 | 405266 |
| Input excluding cached tokens | 164482 | 173111 |
| Output | 3544 | 2011 |

Both remaining misses were t22. Native included unsupported commitments or
incomplete fields. The original n01 target was a single-account follow-up.
A separate reviewer checked the descriptions without seeing results and
corrected it to the ongoing public update included here. Comb matched 18/20
original labels and 20/20 corrected labels. All 20 turns had one gateway
decision, including six cache hits. Gateway medians were 212 ms on misses
and 2 ms on hits. Comb was faster in 12 pairs. Its median paired advantage was
2.73 s on the 14 skill turns and it took 359 ms longer on the six neutral turns.

Codex totals exclude Jev. Catalog budget warnings occurred on 16 native and
17 Comb turns. The experiment compares whole configurations and cannot isolate
the header's contribution. Repetitions are correlated. The known prompts were
selected for difficult drafting, and the six new prompts are now public.
Use fresh holdouts for future claims.

### Skill budget and routing on 17 December 2026

Does Comb reduce fresh input on neutral questions while preserving answer quality?
Comb used more fresh input on the 12 neutral turns at both matched budgets.
At default it used 114726 versus 89848 natively. At 1536 it used 49516 versus
48424. The smaller budget was associated with savings in both arms. Keep the
default unchanged. Both smaller-budget profiles produced catalog warnings on every
turn. An installed plugin can still be absent from the model's view.

The [panel](codex-v1-repeat.json) contains 11 new prompts and five carried over.
Each ran twice in independent read-only sessions, in reverse order on the second
pass. We used V1 because the public Executor benchmark app matched all 50 local
skill files byte for byte. Do not compare absolute results with the 80-skill V2 run.
Each profile had 18 active Apps and 412 plugin skills from 48 plugins. Unrelated
hooks were excluded. The model was GPT-6.3 Astra.

| Configuration | Perfect | Median seconds | Fresh input | Output | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Native | 32/32 | 5.61 | 272765 | 3212 | 721125 |
| Comb | 32/32 | 6.15 | 305580 | 2338 | 670414 |
| Native at 1536 | 32/32 | 5.46 | 126462 | 2851 | 500589 |
| Comb at 1536 | 32/32 | 5.14 | 130603 | 2663 | 493202 |
| Executor | 30/32 | 16.68 | 197048 | 7734 | 1823077 |

Fresh input subtracts reported cached input. Total includes cached input once
and excludes Jev usage. Two blind graders checked the five criteria per answer.
Both originally capped two native ADRs at 2 for mentioning a read-only workspace.
Independent review confirmed the sandbox flag, restoring both to 5. Each grader
capped a different Executor handoff at 2 for an unsupported claim about scheduled
changes or memory spikes. Averaging their grades gave 4.91 overall for Executor.
These prompts often admit correct answers without a skill. They test preservation
of quality and cannot establish a learning advantage.

Native exposed the skills directly. Comb used a vault, the Rust submission hook,
Jev 1.16.0, progressive descriptions, Portuguese lookup and exact reuse. Both
Comb configurations delivered 20 expected skills and abstained on 12 neutral
turns. The compact profile reused ten decisions. Default Comb ran later with
16 hits, including all 12 neutral turns. Executor used Codex app-server with
explicit discovery instructions and per-call approval for reads in the public
benchmark app. Its 42 successful calls included the expected named read on
every skill task and no calls on neutral turns. Two blocked CLI probes were
excluded. Interfaces, concurrency and cache state differed across batches.
Treat these as observed configuration costs.

For the compact Comb versus default native comparison the median of paired
differences was +432 ms on neutral requests and −94 ms on skill requests.
Against compact native those differences were −335 ms and −704 ms. Each
median uses matching prompt and round. The sign change matters.

A separate crossover alternated the order of hooks on and off in one compact
profile on six new neutral questions. The first pass added a median 728 ms
with 177 ms in the gateway. Repeats took 108 ms less with 1 ms in the gateway.
Twenty direct invocations of the warm registered hook took a median 30 ms.
Those observations do not attribute the entire first-turn delay to routing.

Replay the paired measurements locally without credentials or network access.
Use native, limited, compact, automatic and executor for the default native,
limited native, limited Comb, default Comb and Executor arms respectively.
The replay validates usage and pairing. It does not regrade answers.

```sh
node bench/outcomes/paired.mjs bench/outcomes/codex-v1-usage.jsonl native compact
node bench/outcomes/paired.mjs bench/outcomes/codex-v1-usage.jsonl limited compact
```

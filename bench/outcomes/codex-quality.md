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

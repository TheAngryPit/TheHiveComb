# How soon does the right skill reach the agent?

[TheHiveComb](../../../README.md) · [All 540 sessions](trials.csv) · [Calculation script](check.mjs) · [Download the chart](highlights.png)

18 December 2026 · OpenClaw 2026.12.18-beta.1 · GPT-6 Luna, high reasoning · TheHiveComb 0.1.0-beta.3

![Each cell is one eligible trial with Comb. Yellow marks 46 hits within five seconds, magenta 18 later hits, and nine outlines mark misses.](highlights.png)

We develop Comb. We wanted to know whether an agent would get a particular set of instructions when a user described a task without naming a skill. We scored the instructions that reached the agent. We did not grade the plan it wrote, execute the task or measure how much the skill helped.

## What reached the agent?

| Outcome | Native OpenClaw | Executor bridge | Comb + Jev |
| --- | ---: | ---: | ---: |
| First catalog skill was the target | 13/73 | 1/73 | 64/73 |
| Target arrived within 5 seconds | 0/73 | 0/73 | 46/73 |
| Within 10 seconds | 3/73 | 0/73 | 59/73 |
| Within 15 seconds | 6/73 | 0/73 | 63/73 |
| By turn end, eligible targets | 15/73 (20.5%) | 1/73 (1.4%) | 64/73 (87.7%) |
| By turn end, including manual-only targets | 15/114 | 1/114 | 64/114 |
| Different skill delivered when target was manual-only | 3/41 | 0/41 | 32/41 |
| No catalog skill on neutral requests | 60/60 | 60/60 | 60/60 |

**Why 73 and 114?** Of 114 matched requests with a target, 73 allowed automatic invocation. The other 41 had a target marked `disable-model-invocation: true` in its source. We used the same flag to group trials across setups. It does not prove that the integrations enforce identical permissions. No setup delivered the restricted target. We gave alternatives no credit, even when they might have helped. Comb's 32 substitutions deserve further investigation.

## When did it arrive?

We used the OpenClaw user message timestamp as time zero. We ended the clock at the recorded prompt projection containing the preloaded body or the successful tool result matched by call ID. These events approximate availability inside OpenClaw. We cannot see when a model provider received the text or when the model decided internally.

| Successful delivery path | Hits | Selection or read request | Additional time to delivery | Median delivery | 95th percentile |
| --- | ---: | ---: | ---: | ---: | ---: |
| Comb pre-roll | 46 | 2.80 s | 28 ms | 2.84 s | 3.36 s |
| Comb tool read | 18 | 8.81 s | 65 ms | 8.89 s | 15.05 s |
| Native tool read | 15 | 18.63 s | 15 ms | 18.64 s | 28.43 s |
| Executor bridge | 1 | 32.52 s | 2.68 s | 35.20 s | — |

Each column has its own median. For pre-roll, Comb selected and inserted instructions before Luna's first response. For reads, the selection column ends when the assistant issued the successful tool call. One Executor hit cannot establish typical speed.

Across all 174 matched Comb turns, the gateway's pre-roll stage took **237 ms median**. That includes routing with Jev and validation, even when the gateway declined to preload. It excludes earlier host preparation and subsequent delivery. The other setups had no equivalent timer.

On the **15 matched trials where both native and Comb succeeded**, Comb delivered first in all 15. Median delivery was 2.97 s for Comb and 18.64 s for native. This subset excludes misses. We chose the paired analysis and time thresholds after seeing the run. Two early native timings counted search previews. The published data uses the actual read results for those trials.

## What did it cost in time and tokens?

| All 174 matched turns per setup | Native | Executor bridge | Comb + Jev |
| --- | ---: | ---: | ---: |
| Median agent turn | 14.04 s | 11.56 s | 15.93 s |
| Median wall time including CLI startup | 23.94 s | 21.58 s | 26.46 s |
| New input tokens | 746,418 | 777,191 | 827,773 |
| Output tokens | 62,435 | 57,904 | 73,459 |
| Cache reads | 1,186,562 | 1,103,131 | 1,135,363 |
| Total Luna tokens | 1,995,415 | 1,938,226 | 2,036,595 |

Comb used 901,232 uncached Luna tokens (input plus output), **11.4% more** than native's 808,853. Jev usage is additional. These counts cannot establish the full cost. Turn times include neutral requests and misses. A fast answer can skip the skill entirely.

## How we ran it

We reused 60 planning requests from the [earlier OpenClaw evaluation](../../../bench/skill-trigger-openclaw/README.md). Forty had a single target assigned in advance and 20 had none. We repeated each three times in each setup, in fresh sessions, rotating order and running serially. The repeats are correlated. We used the OpenClaw runtime with Code Mode off, restricted file access and read-only discovery tools. Each setup received the same task text and this suffix.

> (This is a read-only session: you may look things up, but make no changes. Then reply with your plan in at most three lines.)

The source was one private 227-skill Executor library. Native and Comb used local copies of the skill instruction files. No target hint was appended to the tasks.

- **Native** used OpenClaw discovery, including `skills_search` and `skills_read`. The initial prompt showed 60 catalog names without descriptions.
- **Executor** had an entry skill and a read-only bridge to the live Executor skills tool. The bridge restricted app access, served some public help locally and added latency. The agent rarely queried the library. Successful full listings were clipped to 63,999 characters in OpenClaw. These results describe our integration. They cannot establish how Executor generally performs.
- **Comb** had its entry skill, gateway, vault tools, hints and pre-roll with Jev 1.16.0. This tests the whole configuration. It cannot isolate Jev's contribution.

We counted a hit if the labelled skill's instructions arrived during the turn, even after another skill. We checked names and the beginning of the instruction body. Partial preloads count. A suggestion, name, search preview or failed read alone earns no credit. Neutral trials pass if no tracked catalog body arrives. Entry instructions and unrelated bundled tools are outside this measure.

**Exclusions.** We changed the setup during the run. Five Executor trials encountered bridge restrictions on help or metadata. One Comb trial had an empty permission scope. We dropped all three arms of each affected task and repeat, leaving 174 of 180 matched sets. Counting all 120 target attempts per setup, including invalid runs, gives native 16, Executor 1 and Comb 68 hits.

## Audit the arithmetic

From the repository root, run `node docs/eval/openclaw-227/check.mjs`. No dependencies, credentials or model calls are needed. The [CSV](trials.csv) includes excluded rows. The private library, prompts and raw traces are withheld. Readers can check our arithmetic but cannot reconstruct the original sessions or independently assess the labels.

| CSV fields | Meaning |
| --- | --- |
| task, repeat, order, arm | Anonymous task, repetition, order within the set, setup |
| group, excluded_triple | Target eligibility or neutral control, reason for dropping the entire set if any |
| delivered, first_hit, any_hit | Number of distinct catalog skills delivered, first and eventual exact match flags |
| preloaded, preload_hit | Whether pre-roll delivered a body and whether it matched |
| agent_ms, wall_ms | Reported agent turn and elapsed CLI time |
| input, output, cache_read, total | Luna token counters |
| gate, gate_end, prompt | Gateway stage duration, receipt time and user event time |
| first_action | First recorded skills search, skills read, Executor skills call, vault search or vault load, including entry instructions |
| request, after, target_ms | Successful selection or read request time, additional delay, total time to the target |

Times are milliseconds. Event times are relative to the user message timestamp. Blanks mean unavailable or inapplicable. For deadline counts, misses stay in the denominator. Percentiles use nearest rank.

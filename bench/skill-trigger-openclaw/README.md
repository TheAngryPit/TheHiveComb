# Skill loading in OpenClaw

The [Claude Code benchmark](../skill-trigger/README.md#claude-code-results) asked whether an agent loads the right skill when the user never mentions skills. These OpenClaw trials asked the same question. The controlled trial measured correct loads; the earlier live rollout measured follow-through. They are different metrics.

## Controlled OpenClaw results

On November 26, 2026, OpenClaw 2026.11.10 ran 60 held-out planning-only requests three times per arm against the same 227-skill vault. Forty requests had a labelled target and 20 had none, giving each arm 120 target trials and 60 no-match trials. The six arms paired three ways of reaching the same skills (native OpenClaw tools, the vault plugin and Executor's skills tool) with and without a hint. Each hinted arm received the same decision for a request and repeat, phrased for its own tools. The plugin's own hint was disabled so the benchmark controlled the extra line.

| Outcome | Native | Vault | Executor | Native + hint | Vault + hint | Executor + hint |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Loaded the labelled skill | 12/120 (10.0%) | **70/120 (58.3%)** | 20/120 (16.7%) | 69/120 (57.5%) | **103/120 (85.8%)** | 89/114 (78.1%) |
| Same, on the 26 targets native OpenClaw could invoke | 15.4% | 66.7% | 14.1% | 88.5% | 88.5% | 78.7% |
| Loaded nothing when no skill matched | 60/60 | 60/60 | 60/60 | 60/60 | 51/60 | 52/60 |

Of 1,080 scheduled trials, six timed out, all in Executor + hint; they are excluded from that arm's scored denominator. No trial was classified as invalid for a mismatch in the expected tools, listed skills or hint. Scoring counted actual loads of the labelled skill, not plans or task completion.

Native OpenClaw would not let the model invoke 14 of the 40 targets because the skills disabled model invocation. The other arms exposed those targets in this test. Native OpenClaw also listed only part of the vault in its prompt; eligible skills omitted from the list could still be found by search. On the 26 targets every arm could invoke, native + hint and vault + hint tied at 88.5%. The vault + hint arm loaded a skill on nine no-match trials, and when its hint was wrong it found the labelled skill only 26.1% of the time.

This is one agent model, one OpenClaw version and one vault. A later hinted run on fresh requests matched the labelled skill in 49.2% of target trials; blind review accepted some other choices. That was a different run, not a replication of the comparison above. The results are specific to these requests and scoring rules, not a general product ranking. This page reports aggregates, not trial-level data or a runnable benchmark.

## Live vs bench

The controlled trials above count loads of a known target. A live session has no labelled answer. We can count whether a load followed a suggestion, but we cannot tell whether the suggestion caused it, whether the skill was right, or whether the task succeeded.

| One OpenClaw installation | Menus as a share of decisions | Single-skill hints followed by a load |
| --- | ---: | ---: |
| Baseline through 1 December 2026 | 64.5% | 27.7% |
| Interim reading, 3–6 December 2026 | 177 of 959 (18.5%) | 81 to 84 of 156 (51.9% to 53.8%) |

The interim sample covered approximately 10:00 UTC on 3 December to 10:00 UTC on 6 December. It excluded scheduled turns and skipped rows. The [original aggregate](https://github.com/TheAngryPit/TheHiveComb/commit/c4c0d46f781d03d7ab71e7253e5e71f372317dc4) identified 81 loads of the named skill. It could not attribute three further loads to a hint or a menu, which gives the range above.

On 8 December, the gateway began [crediting native skill reads](https://github.com/TheAngryPit/TheHiveComb/pull/11) and [distinguishing user turns](https://github.com/TheAngryPit/TheHiveComb/pull/12). The interim reading predates those changes. It cannot settle the 15 December check.

For a new reading, follow [the measurement guide](../../docs/install.md#measure-what-happened-after-a-hint). Use at least 72 hours of post-update OpenClaw activity from turns started by a person. Check that the plugin records the agent on new decisions. The targets are at most 25% menus and at least 50% of single-skill hints followed by any recorded load. Report the two counts with each rate. A window with no single-skill hints has no follow-through rate.

### Live OpenClaw follow-through

In a separate historical sample, **25.4% of single-skill hints** were followed by a recorded load. The historical sample contained 1,151 decisions through December 1, 2026, including menus and decisions that showed no hint. The denominator for 25.4% is the single-skill hints, not all 1,151 decisions. In the same sample, three-skill menus made up 65.8% of decisions, and 12% of those menus were followed by a load of one of their suggestions.

This observation measures follow-through, not whether the skill was right, whether the hint caused the load or whether the task succeeded. The earlier tracking could credit a load to a later hint, so the percentage also depends on how loads were matched to hints. Do not compare it directly with the controlled correct-load rate above or treat it as a current rollout rate.

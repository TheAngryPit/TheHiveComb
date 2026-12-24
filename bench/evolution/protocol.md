# OpenClaw benchmark protocol

Start with the user's normal request in a real OpenClaw session. A fast answer
that never needed a skill can pass every writing criterion while discovery fails.
Keep each observation separate.

## Run the checks

Use Node 26 and a checkout with the build prerequisites installed.

```sh
npm run build
npm run bench:verify
```

This runs the [verification journeys](../../.agents/skills/verify-comb-benchmark/SKILL.md),
including the [bounded checks](../../.agents/skills/formal-verification-benchmark/SKILL.md)
and the seven performance requirements below. The offline run needs local
loopback for isolated plugin tests. The report stays in the ignored
`.agents/skills/verify-comb-benchmark/evidence/latest.json`. Save a private
copy before the next run. CI runs the evidence tests, bounded checker and
plugin tests without contacting hosted models.

Use `node bench/evolution/openclaw-live.mjs` to preview the panel. With the
[installed prerequisites and approval](../../.agents/skills/verify-comb-benchmark/features/live.md),
run `npm run bench:verify -- --live`. This creates three fresh main-agent
sessions, uses provider quota and retains normal session history. No channel
delivery is requested. The installed gateway can differ from the checkout.
Record the installed build separately. This checks only the Comb path.

| Layer | Evidence | What it leaves open |
| --- | --- | --- |
| [Historical OpenClaw](../skill-trigger-openclaw/README.md) | 227 skills, 60 prompts, three rounds per arm, aggregate loads | Original individual trials unavailable. Compare common eligibility separately. |
| [V1 usage](../outcomes/codex-quality.md) | Frozen Codex inputs and costs | The 1536-token skill budget changed visibility. Two rounds cannot establish a speed win. |
| [V2 Jev routing](../jev-router/parity.mjs) | 60 exact targets and 21 abstentions scored on recorded responses with the current decision code | No new model call, host delivery or live latency. |
| [V2 pre-roll](preroll.mjs) | Local lookup on simulated partial text, speech corrections and cancellations | No live keystrokes, microphone, remote model or measured host overlap. |
| [Live OpenClaw smoke](openclaw-smoke-v1.json) | Fresh prompt hash, harness and session matched to completed run and preload receipt | No native control, independent read, application marker or speed claim. |
| [Paired evaluation](evidence.mjs) | Two configurations on the same host and panel | Requires independently collected observations. The evaluator cannot authenticate supplied records. |

The 138 historical files are pinned in [anchors.json](anchors.json) at
`ec2fb4775bf32716f42176ae2618034ff5ea69db`. The three-case smoke panel is pinned separately at d88d980. Add a new version when changing
tasks, skills or criteria. Preserve existing rows and their denominators.
Retain timeouts and failed runs. Never silently rerun only a losing cell.

## Collect matched trials

For each harness, compare native versus Comb and separately compare Comb
versus Executor. Keep the same host version, runtime, model, tools, Apps,
plugins, permissions, catalog contents and effective skill context limit.
Use full profiles and record omissions. Only the delivery mechanism changes.
Treat a different harness, budget, approval path or artificial tool restriction
as a separate series. Report how many skills are installed, authorized,
invocable and visible. Include plugin-only targets, ambiguous requests,
corrections and negative controls. Check that shortcuts still work.

Run `node bench/evolution/evidence.mjs input.json`. The
[example](../../.agents/skills/verify-comb-benchmark/features/evidence-input.json)
is deliberately insufficient for a performance claim. The first
[fixture](evidence.test.mjs) shows the required structure.

- Freeze an ordered panel of id, prompt, kind and expectedSkill before running.
  Bind each environment digest to SHA-256 of JSON.stringify(panel) in UTF-8.
  Hash the actual prompt independently as promptDigest. Record host, version,
  runtime, model, apps, plugins, catalog and permissions in environment.
- Use one stable configuration identifier per side. The labels openclaw and
  control identify the candidate and reference within an OpenClaw pair.
  Number repetitions from one and give each observation a unique order.
- Omit an unobserved skill field. Use null only when absence was observed.
  Record selectedSkill from a routing decision, deliveredSkill from confirmed
  injection and loadedSkill from an actual successful read. Never fill one
  from another. A native read can occur without a prior preload.
- Use applicationMarker only for an independently checked behavior specified
  before the run, such as a unique output rule found only in the skill.
  Preserve separate blind answer scores and corrections. Report eligible
  targets on both sides alongside total coverage and neutral false positives.
- Optionally record `procedureFollowed` as true or false from an independent
  check of the actual requested procedure. Use null or omit it when that
  outcome cannot be established. Set the criterion before the run and record
  its evidence without storing the response in the evaluation record. The
  `procedure` tally reports this outcome independently of the marker. The
  `procedureWithExpectedSkill` tally additionally requires observed delivery
  and loading of the expected skill. A missing observation remains unknown,
  while an observed absence or different skill cannot receive attribution.
  This association alone does not establish that the skill caused the result.
- Separate a new session from a warm decision cache. Retain raw end-to-end
  durationMs, gateway time, fallback calls, cache hits, uncached input,
  cached input, output and external routing usage. Unknown costs stay unknown.
  The OpenClaw smoke test reports the host's usage snapshot with unknown
  coverage. On a multi-call turn this can reflect only the last call. For
  whole-turn totals, reconcile all provider messages and count the final
  usage for each unique message once. Keep cache reads and writes separate.
  Do not add the host snapshot to the reconciled total.

## Before claiming a performance difference

Supply a trace or report reference for each field in performance. The CLI
checks presence and pairing. A reviewer must inspect the evidence itself.

| Field | Required evidence |
| --- | --- |
| limiter | Profile separately and identify the bottleneck. |
| tuning | Match production settings, flags, model, cache policy and tool inventories. |
| limits | Check units, work counts and plausible physical limits. |
| errors | Verify correct outputs and count failed, missing and timed-out actions. |
| repeatability | Alternate which side starts for at least five repetitions per case. Report median, range and paired deltas. |
| relevance | Measure user-visible elapsed time including startup and additional decisions. |
| work | Correlate timed work with requests, completed runs and delivery evidence. |

If evidence is insufficient, report the measured observations and mark the
performance comparison inconclusive. A structurally eligible report still
needs review of its measurements.

## Reading the first results

On 18 December 2026 the installed OpenClaw 2026.12.15-beta.3 (549595b)
with GPT-6.3 Astra and Jev 1.16.0 returned preload receipts for humanizer
and openclaw-readme-standard on the two target sessions. The arithmetic
session finished without a preload activation. The plugin entry file
matched the checkout. The live smoke test reports application as unknown.

The gateway decision log in this installation has no run identifier.
`prompt_window` means a single new entry matched the installed harness and
prompt hash during the request. A concurrent identical prompt could confound
this attribution. Delivery is checked separately against the session and
completed run. A no-fit result can still trigger the native decision path.
The isolated neutral test observed one preload call followed by two native
evaluations, without injecting a skill. It does not measure hosted latency.

The historical OpenClaw experiment counted actual loads. With matched hints,
native and vault both reached 88.5% on mutually invocable targets. Broader
coverage changed the all-target comparison. The later Codex answer rubric
did not require a load. Neither series measures improvement over the other.

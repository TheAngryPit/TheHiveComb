# Live OpenClaw sessions

## Sub-features

Check two known target skills and a neutral question against the installed gateway.

## How to get to it (user POV)

Use an authorized local OpenClaw with the main agent, the Comb plugin, enabled preload and the skills named in the smoke panel. Validate the installed revision before comparing with a checkout. Confirm the three synthetic prompts may reach the configured providers and use quota.

## Driving it with subprocess

Run `npm run bench:verify -- --live`. Require three matched decisions, two confirmed deliveries and no preload on the neutral control. Check the recorded gateway and agent times separately.

## Gotchas

The local CLI creates fresh sessions with normal history retention. There is no channel delivery. Session records and gateway telemetry remain with their owners. No production settings are changed. This does not compare a native control or establish that a model applied a skill. Never infer speed or cross-host superiority from this smoke test.

The decision log may omit run identifiers. In that case the output marks
`decision_binding` as `prompt_window`. This is a match by new bytes, prompt
hash and harness, not a causal identifier. Require independent activation
receipts for delivery and discard overlapping identical submissions.

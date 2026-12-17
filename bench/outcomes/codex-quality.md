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

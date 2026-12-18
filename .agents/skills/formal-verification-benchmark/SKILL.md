---
name: formal-verification-benchmark
description: Check evidence separation and timing eligibility when bench/evolution/evidence.mjs changes.
---

Run from the repository root with Node.js: `node .agents/skills/formal-verification-benchmark/check.mjs`. It imports the real `evaluate` function. An optional first argument selects a scratch copy of that module for mutation testing.

Coverage: `bench/evolution/evidence.mjs`, `evaluate`, specifically selection, delivery, loading and application tallies, environment equality, and performance eligibility. Selection must not establish delivery, loading or application; otherwise a report could claim an unobserved skill was used. Missing observations must stay unknown. All run environments must match. Timing is ineligible without model and host identity, stable per-side configuration, prompt digests, chronological and alternating repetitions, five repetitions, every documented performance check, measured work, durations, consistent observations and known successful outcomes.

The generator exhausts 64 combinations of delivery, loading and application for one selected target, checks each of nine environment keys, and checks individual missing timing prerequisites. It does not exhaust all inputs, establish the truth of supplied observations, verify benchmarking instrumentation, or check other call paths. A failure identifies an assertion; reproduce with the fixture in `check.mjs` and inspect `evaluate` before deciding whether the code or expectation is wrong. Intended contract changes require updating the check and its bounds, then rerunning it and a scratch mutant that breaks each changed property. Do not weaken assertions to hide a defect.

Sync baseline: d88d9803516fd0403584c6ca13eb5920968b963e. Node 26.15.1 passed 96 cases. Eight syntax-valid scratch mutations failed assertions for delivery, unknowns, environment mismatch, repetition count, configuration changes, prompt substitution, chronology and application without delivery. Move this record only after checking coverage against the new commit. For later drift use `pstack-maintain-formal-verification-skill`.

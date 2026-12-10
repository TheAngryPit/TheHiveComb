---
name: debug-flaky-test
description: "Find why a test passes sometimes and fails sometimes and make it deterministic. Use when a test fails in CI but not locally, or fails one run in twenty."
license: MIT
---

# Debug flaky test

## Steps

1. Run the test many times in a loop and in random order to measure how often it fails.
2. Capture the failing output and compare it with a passing run.
3. Look for time, randomness, shared state, network, ordering and parallelism.
4. Fix the cause: inject a clock, seed the generator, isolate the state, wait on a condition not a sleep.
5. Run the loop again to prove the failure rate is zero over a large number of runs.

## Watch for

- Retrying the test is not a fix.
- Do not add a longer sleep.

---
name: review-test-quality
description: "Audit the tests in a change for usefulness: do they fail when the code breaks, do they assert behavior, are they stable. Use when asked whether the tests are good enough, not whether the code is."
license: MIT
---

# Review test quality

## Steps

1. For each new test, name the behavior it protects in one sentence; if you cannot, flag it.
2. Mutate the code mentally or for real: remove a branch and see whether any test notices.
3. Flag tests that assert on mocks, on private details or on the exact text of a log line.
4. Look for sleeps, shared state, wall-clock time and test order dependence.
5. List missing cases by risk, not by line coverage.

## Watch for

- High coverage with no assertions is worse than low coverage.
- Do not ask for tests of trivial getters.

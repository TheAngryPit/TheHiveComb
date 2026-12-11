---
name: write-unit-tests
description: "Write focused unit tests for a function or class: cover normal use, edge cases and failures, with clear names. Use when code exists without tests, or a new function needs them."
license: MIT
---

# Write unit tests

## Steps

1. Read the code and list its inputs, outputs and side effects.
2. Write one test for the main path, then one per branch and boundary value.
3. Name each test after the behavior, not the method.
4. Use real objects where cheap and replace only slow or external dependencies.
5. Break the code on purpose to see each test fail, then restore it.

## Watch for

- Do not assert on private state.
- One reason to fail per test.

---
name: plan-feature-flag-rollout
description: "Plan a gradual rollout of a feature behind a flag: who gets it when, what to watch, and how to turn it off. Use when a risky or user-visible feature is about to ship and should not go to everyone at once."
license: MIT
---

# Plan feature flag rollout

## Steps

1. Define the flag, its default and who owns it.
2. Choose the stages: internal, a small percentage, half, everyone, with the time at each.
3. Pick the metrics and the thresholds that stop the rollout.
4. Test turning the flag off in production before turning it on for users.
5. Schedule the cleanup that removes the flag and the dead code.

## Watch for

- A flag with no owner lives forever.
- Do not nest flags that depend on each other.

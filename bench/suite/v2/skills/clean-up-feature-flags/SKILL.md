---
name: clean-up-feature-flags
description: "Remove feature flags that have done their job: find flags fully on or fully off for a long time, delete the dead code path and its tests, and retire the flag in the flag service. Use when flag checks pile up in the code or a launched feature still sits behind a flag. Not for planning how to roll out a new feature."
license: MIT
---

# Clean up feature flags

## Steps

1. List every flag with its current state, age and last change.
2. Pick the ones that have been at 100% or 0% for a set period.
3. Remove the losing code path, its tests and its configuration, one flag per pull request.
4. Deploy, then delete the flag from the flag service.
5. Require an owner and an expiry date on new flags.

## Watch for

- Delete the flag in the service only after no deployed version reads it.
- Some flags are kill switches meant to stay. Mark them and leave them.

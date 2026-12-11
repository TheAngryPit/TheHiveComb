---
name: speed-up-ci
description: "Make a slow CI pipeline faster by measuring where the time goes and cutting it: caching, parallelism, skipping unchanged work. Use when pull requests wait too long for checks."
license: MIT
---

# Speed up ci

## Steps

1. Collect timings for each step over the last ten runs and rank them.
2. Cache what is downloaded or built the same way every time.
3. Split the longest job into parallel shards with balanced runtimes.
4. Skip jobs whose inputs did not change, using path filters.
5. Re-measure and report the new median and the worst case.

## Watch for

- Do not weaken the checks to make them quick.
- A cache that is never invalidated causes impossible bugs.

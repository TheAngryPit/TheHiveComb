---
name: debug-slow-query
description: "Diagnose and speed up a slow database query using its execution plan: find the scan, the bad join or the missing index. Use when one query is slow or a page is slow because of the database."
license: MIT
---

# Debug slow query

## Steps

1. Get the exact query with real parameters and run it with the engine's explain and analyze options.
2. Find the node that takes the time and compare estimated rows with actual rows.
3. Check for full scans, sorts spilling to disk and joins in a bad order.
4. Try the smallest fix first: an index that matches the filter and sort, or a rewritten condition.
5. Re-run the plan and report before and after timings on warm and cold cache.

## Watch for

- An index you add slows writes; say how much.
- Stale statistics make every plan lie.

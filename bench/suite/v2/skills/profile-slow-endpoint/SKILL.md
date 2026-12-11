---
name: profile-slow-endpoint
description: "Find where the time goes in a slow HTTP endpoint or page across the whole request: middleware, handler code, many small queries, calls to other services, serialization and pool waits. Use when a route is slow and nobody knows yet which part is slow. Not for tuning one SQL statement already known to be the problem."
license: MIT
---

# Profile slow endpoint

## Steps

1. Measure the endpoint's latency distribution (p50, p95, p99) with a realistic request.
2. Trace one slow request end to end, with a span for the middleware, the handler, each query and each outbound call.
3. Look for N+1 queries, serial calls that could run in parallel, large payloads, and waits on locks or connection pools.
4. Fix the largest span first and measure again.
5. Add a latency budget and a per-span dashboard so the next regression shows.

## Watch for

- Averages hide the tail. Compare percentiles before and after.
- Do not add a cache before you know which part is slow.

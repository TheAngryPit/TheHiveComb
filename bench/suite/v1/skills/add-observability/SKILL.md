---
name: add-observability
description: "Add logging, metrics and tracing to a service so problems can be found without a debugger. Use when a service is a black box in production or an incident showed there was nothing to look at."
license: MIT
---

# Add observability

## Steps

1. List the questions you could not answer last time something broke.
2. Add structured logs at boundaries with a request id, never inside tight loops.
3. Add counters and latency histograms for the operations users care about.
4. Propagate trace context across service calls.
5. Build one dashboard and one alert that would have caught the last incident.

## Watch for

- Do not log secrets or personal data.
- Metric labels with unbounded values explode the bill.

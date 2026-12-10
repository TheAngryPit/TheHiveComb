---
name: triage-alert
description: "Decide how serious a firing alert is and what to do first: check scope, user impact and recent changes, then page, mitigate or snooze. Use when an alert fires and someone has to decide whether it is real."
license: MIT
---

# Triage alert

## Steps

1. Read what the alert actually measures and its threshold before looking at the graph.
2. Check whether users are affected: error rate, latency, failed signups or orders.
3. Look at what changed in the last hour: deploys, config, traffic, dependencies.
4. Pick a severity using the team's table and say it out loud in the channel.
5. Take the cheapest safe mitigation first; investigate after impact stops.

## Watch for

- A noisy alert is still a bug; file a ticket to fix the alert.
- Do not close an alert you cannot explain.

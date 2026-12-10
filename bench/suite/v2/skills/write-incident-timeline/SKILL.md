---
name: write-incident-timeline
description: "Build an accurate, timestamped timeline of an incident from logs, chat messages, alerts and deploy history. Use when an outage is over and the sequence of events needs to be written down before memory fades."
license: MIT
---

# Write incident timeline

## Steps

1. Collect sources: alert times, deploy log, chat export, dashboards, customer reports.
2. Convert every timestamp to one timezone, and say which.
3. Order events and label each as detection, action, change in impact, or resolution.
4. Mark each entry with its source so a reader can check it.
5. Note gaps where nobody knows what happened, rather than filling them with guesses.

## Watch for

- Do not include opinions or blame in the timeline itself.
- Times from different systems can drift by minutes; say so.

---
name: service-coverage
description: Assign multilingual service agents to time windows while honoring availability uniqueness and language matching.
---

# Service-window coverage

Read `input.json`. Save `result.json` with `assignments` and `uncoveredSeats`. Each assignment contains `windowId` and `agentId`. Each uncovered seat contains `windowId` and `language`.

An agent can cover at most one window. An agent qualifies when they speak the window language. Expand each window into its required number of seats and maximize the number covered. When several complete assignments are possible, prefer exact-language agents over agents who speak additional languages. For remaining ties, assign the lowest agent IDs first. Sort windows by their input order and seats within a window by agent ID.

---
name: define-slos
description: "Define service level objectives for a service: choose indicators users feel, set targets and windows, compute error budgets, and agree what happens when the budget runs out. Use when a team argues about reliability without numbers, or wants alerts tied to user impact. Not for adding logs, metrics and traces to a service."
license: MIT
---

# Define SLOs

## Steps

1. List the main user journeys and pick an indicator for each, such as availability or latency.
2. Measure current performance from the data you already have.
3. Set targets slightly below current performance and choose the window.
4. Compute the error budget and set burn-rate alerts on it.
5. Write the policy for when the budget is spent, and review the targets every quarter.

## Watch for

- One hundred percent is never the target. It leaves no room to ship.
- An SLO nobody acts on is a dashboard. Agree on the consequence before you publish it.

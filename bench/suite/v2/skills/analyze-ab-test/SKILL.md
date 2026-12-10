---
name: analyze-ab-test
description: "Analyze an A/B experiment: check that assignment was random and balanced, compute the effect with a confidence interval, test significance correctly, and say whether to ship. Use when an experiment has run and someone asks whether the variant won or whether to stop it. Not for writing a general reporting query."
license: MIT
---

# Analyze A/B test

## Steps

1. Check the sample ratio and that users were assigned before they were exposed.
2. Compute the primary metric per arm with its confidence interval.
3. Apply the test that was planned, and correct for peeking or many metrics.
4. Look at guardrail metrics and key segments for harm.
5. Write the decision, ship, stop or keep running, with the numbers behind it.

## Watch for

- Stopping the moment the result looks good inflates false wins.
- A significant result can still be too small to matter. Report the effect size.

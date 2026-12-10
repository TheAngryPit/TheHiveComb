---
name: tune-noisy-alerts
description: "Reduce noise across a team's alerting: find alerts that fire often without anyone acting, fix thresholds and durations, merge duplicates and replace cause alerts with user-impact alerts. Use when on-call is paged so often that people ignore pages. Not for deciding what to do about one alert that is firing right now."
license: MIT
---

# Tune noisy alerts

## Steps

1. Export a month of pages, marking whether each one led to an action.
2. Rank alerts by number of pages and by the share that were actionable.
3. For each noisy alert, delete it, raise its threshold, add a duration, or send it to a ticket queue instead of a pager.
4. Replace cause alerts (CPU, disk) with symptom alerts on what users feel, where you can.
5. Compare the page count two weeks later.

## Watch for

- An alert nobody acts on is worse than none: it teaches people to ignore the pager.
- Do not delete the only alert covering a real failure mode; move it to a ticket instead.

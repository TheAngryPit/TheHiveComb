---
name: incident-timeline
description: Normalize incident timestamps, order event records, and remove exact duplicate observations without losing source attribution.
---

# Incident chronology

Read `input.json`. Save `result.json` with `timezone: "UTC"`, an `events` array whose entries contain `at`, `source`, and `event`, and `duplicateCount`.

Timestamps are ISO-8601 clock times with an explicit UTC offset or `Z`. Apply `incidentDate` when a timestamp has no date. Normalize all events to UTC with seconds and a trailing `Z`.

When exact-event deduplication is enabled, treat records as duplicates when their normalized instant, source, and event text match. Keep one copy. Exclude source record IDs from the final chronology. Sort by UTC instant, then source, then event text using ascending lexical order.

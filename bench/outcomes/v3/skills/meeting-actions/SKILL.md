---
name: meeting-actions
description: Convert rough meeting notes into a deduplicated action list and explicit decisions. Use when notes include owners, dates, dependencies, or repeated commitments.
---

# Meeting follow-ups

Read `input.json`. Save `result.json` with `actions` and `decisions` arrays. Each action has `task`, `owner`, `due`, `status`, and `dependency`. Each decision has `decision` and `depends_on`.

For each note, distinguish a concrete commitment from background discussion or a decision. Capture the task, named owner, and stated due date. Use `null` when the notes do not supply one. Keep dependencies attached to the decision they affect. Do not invent status, owner, or timing.

Merge repeated commitments when the task and owner agree. Keep the clearest wording and latest stated date. Sort actions by due date in the order the notes use, with undated actions last, then by their first appearance. New commitments have status `open`. Use `null` for a dependency that does not apply.

Emit decisions without adding recommendations.

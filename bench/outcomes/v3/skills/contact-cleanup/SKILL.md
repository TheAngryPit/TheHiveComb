---
name: contact-cleanup
description: Normalize contact email keys, merge duplicate records, and retain the newest profile with a deterministic tag union.
---

# Contact record cleanup

Read `input.json`. Save `result.json` with `contacts` and `mergedRecords`. Each contact contains `name`, `email`, `updatedAt`, and `tags`.

Trim and lowercase email addresses before grouping records. For each email, retain the name and update timestamp from the newest record. Merge tags from every record in the group, removing duplicates and sorting ascending. Emit one contact per normalized email with trimmed name, normalized email, retained `updatedAt`, and sorted `tags`.

Sort contacts by normalized email. `mergedRecords` counts input records beyond the one retained per email. Do not infer missing names or alter timestamps.

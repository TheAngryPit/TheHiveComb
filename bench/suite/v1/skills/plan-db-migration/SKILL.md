---
name: plan-db-migration
description: "Plan a schema change on a live database without downtime: expand, backfill, switch, contract. Use when someone wants to add, rename, split or drop a column or table that production traffic is using."
license: MIT
---

# Plan db migration

## Steps

1. Write the end state of the schema and the current one side by side.
2. Split the change into steps that each work with both the old and the new application code.
3. Add the new structure first, nullable or with a default that does not rewrite the table.
4. Deploy code that writes both, backfill the old rows, then deploy code that reads the new one.
5. Drop the old structure in a later release, after one full cycle of confidence.

## Watch for

- Adding a column with a volatile default can lock the table on some engines.
- Never combine a rename and a type change in one step.

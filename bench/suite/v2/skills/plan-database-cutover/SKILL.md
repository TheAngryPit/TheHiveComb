---
name: plan-database-cutover
description: "Plan moving an application's data from one database system to another, such as MongoDB to Postgres or a self-run server to a managed service: copy, change capture or dual writes, parity checks, cutover and rollback. Use when the data store itself is being replaced. Not for changing columns or tables inside the database you already run."
license: MIT
---

# Plan database cutover

## Steps

1. Inventory the data, the access patterns and every feature of the old store the code relies on.
2. Choose the copy method: snapshot plus change data capture, or dual writes from the application.
3. Verify parity while both stores run, with counts and checksums per partition.
4. Move reads, then writes, behind a switch, with a rollback you have rehearsed.
5. Keep the old store read-only until a set date, then decommission it.

## Watch for

- Differences in types, collation and time handling between engines break things quietly.
- Measure the real write-freeze window in a rehearsal, not on paper.

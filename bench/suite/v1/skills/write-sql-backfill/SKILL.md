---
name: write-sql-backfill
description: "Write a safe, resumable script that fixes or fills a large number of existing rows in batches. Use when data in a big table must be corrected or populated after the fact and a single UPDATE would lock it."
license: MIT
---

# Write sql backfill

## Steps

1. Define exactly which rows are wrong with a SELECT and count them first.
2. Pick a stable key to page by and a batch size small enough to commit in under a second.
3. Write the update so running it twice changes nothing the second time.
4. Sleep between batches or watch replica lag, and log the last key processed.
5. Verify with the same SELECT, which should now return zero rows.

## Watch for

- Never page by offset on a table that is being written to.
- Run it on a copy or a single batch before the whole table.

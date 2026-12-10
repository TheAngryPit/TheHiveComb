---
name: write-data-purge-job
description: "Write a recurring job that deletes or archives old data by a retention rule: small batches ordered by an index, archive before delete, a dry-run mode and monitoring. Use when tables grow forever, events must go after N days, or a privacy rule requires deletion. Not for a one-off correction or fill of existing rows."
license: MIT
---

# Write data purge job

## Steps

1. Write down the retention rule for each table and who approved it.
2. Select rows by an indexed column in small batches with a pause between them.
3. Archive to cheap storage first when the data may be needed again.
4. Add a dry-run mode that reports counts, and log every run.
5. Schedule it, monitor duration and rows removed, and alert when it stops running.

## Watch for

- Deleting from the middle of a huge table leaves bloat. Plan for vacuum or partitioning.
- Check foreign keys and backups: purged data may still live in both.

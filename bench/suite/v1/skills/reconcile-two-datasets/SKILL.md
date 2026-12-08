---
name: reconcile-two-datasets
description: "Compare two lists of records from different systems and explain every difference: missing on either side, mismatched values, duplicates. Use when totals disagree between a billing system and a database, or an import must be checked against its source."
license: MIT
---

# Reconcile two datasets

## Steps

1. Agree on the key that identifies a record in both and normalize it the same way.
2. Count both sides and look for duplicate keys before comparing anything.
3. Join on the key and split the result into only-left, only-right and in-both.
4. For records in both, compare each field and group differences by kind.
5. Report counts, a few examples of each kind, and the likely cause.

## Watch for

- Rounding and timezones create fake differences.
- Do not decide which side is right without asking.

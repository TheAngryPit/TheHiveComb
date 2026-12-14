---
name: variant-summary
description: Calculate variant conversion rates and absolute and relative lifts while preserving limits in the supplied data.
---

# Variant summary

Read `input.json`. Save `result.json` with `rates` in input order, `absoluteLift`, `relativeLift`, and `uncertainty`. Each rate contains `variant`, `converted`, `assigned`, and `rate`.

For each variant calculate `converted / assigned`, rounded to the requested rate decimal places. Use the first listed variant as control and the second as the comparison. Absolute lift is comparison rate minus control rate. Relative lift is absolute lift divided by the control rate. Round both to the requested lift decimal places.

Do not infer statistical significance from aggregate counts. If the supplied uncertainty policy says not to compute it, emit `not_computed_insufficient_data`.

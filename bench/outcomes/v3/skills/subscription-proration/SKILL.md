---
name: subscription-proration
description: Calculate subscription credits for cancellations using explicit service-period boundaries and cent-level rounding.
---

# Unused-time credits

Read `input.json`. Save `result.json` with `adjustments` and `totalCreditCents`. Each adjustment has `accountId`, `periodDays`, `unusedDays`, `creditCents`, and `reason`.

Treat `periodEndExclusive` as the first day outside the service period. Count calendar days from period start to that date. When credit is allowed, unused days run from the effective cancellation date to the exclusive period end. Because `chargeForCancellationDay` is false, the cancellation date itself is the first unused day. A cancellation on period start therefore has the full period unused. When credit is disabled, unused days and credit are zero.

Calculate monthly fee cents multiplied by unused days divided by period days. Round once to the nearest cent using half-up rounding. Do not use floating-point currency rounding. Use `unused_time` when credit applies and `policy_no_credit` otherwise. Preserve account order.

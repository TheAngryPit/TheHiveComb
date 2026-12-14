---
name: expense-review
description: Apply meal caps, receipt thresholds, alcohol exclusions, and duplicate detection to reimbursement claims.
---

# Expense claims

Read `input.json`. Save `result.json` with `decisions` in input order and `approvedTotalCents`. Each decision has `claimId`, `status`, `approvedCents`, and `reason`.

A duplicate has the same merchant, date, and submitted amount as an earlier claim. Keep the first claim and reject later duplicates. For other claims, subtract non-reimbursable alcohol before applying the meal limit. Approve the remaining amount up to the meal limit. A receipt is required only when the submitted amount is strictly above the receipt threshold. If a required receipt is absent, reject the claim.

Use `approved` when the full eligible amount is reimbursed, `reduced` when the policy reduces a valid claim, and `rejected` when it is a duplicate or required evidence is absent. Sum approved cents into the total.

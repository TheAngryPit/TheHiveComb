export const cases = [
  {
    id: 'meeting-actions', category: 'operations', skill: 'meeting-actions',
    prompt: 'Read input.json and save result.json with actions and decisions. Each action needs task, owner, due, status, and dependency. Each decision needs decision and depends_on. Merge repeated commitments for the same task and owner, keep the clearest wording and latest stated date, use null when owner, date, or dependency is absent, mark new actions open, sort dated actions by their stated weekday and put undated actions last, then keep first appearance order for ties. Treat can check as a commitment. For task text use the original verb and object, capitalizing the first word and removing owners, dates and punctuation. Resolve confirm from the preceding clause. Keep weekday names. Split decisions at until, keeping the preceding text as decision and the following condition as depends_on without final punctuation. Do not invent details.',
    input: {
      notes: [
        { at: '09:12', text: 'Mara will send the revised launch checklist by Thursday.' },
        { at: '09:18', text: 'Dev can check whether the staging alert is still firing. No date agreed.' },
        { at: '09:31', text: 'Mara: I will send the revised launch checklist by Thursday, yes.' },
        { at: '09:44', text: 'Keep the old pricing page live until Lee confirms the redirect. Lee to confirm by Wednesday.' },
      ],
    },
    expected: {
      actions: [
        { task: 'Confirm the redirect', owner: 'Lee', due: 'Wednesday', status: 'open', dependency: null },
        { task: 'Send the revised launch checklist', owner: 'Mara', due: 'Thursday', status: 'open', dependency: null },
        { task: 'Check whether the staging alert is still firing', owner: 'Dev', due: null, status: 'open', dependency: null },
      ],
      decisions: [{ decision: 'Keep the old pricing page live', depends_on: 'Lee confirms the redirect' }],
    },
  },
  {
    id: 'inventory-reorder', category: 'supply-operations', skill: 'inventory-reorder',
    prompt: 'Read input.json and save result.json as an object with a recommendations array containing one recommendation per item in input order. For each, include sku, reorderPoint, inventoryPosition, orderUnits, and status. Reorder point equals average daily units times lead time days plus average daily units times safety days. Inventory position equals on-hand plus open-purchase units. Use status order below the reorder point. Order enough to reach it, rounded up to a whole pack, or order zero and mark hold when at or above it. Use integer quantities and never return a negative order.',
    input: {
      policy: { safetyDays: 3, packSize: 6, onlyRecommendBelowReorderPoint: true },
      items: [
        { sku: 'CAB-2M', averageDailyUnits: 4, leadTimeDays: 5, onHand: 22, openPurchaseUnits: 4 },
        { sku: 'ADP-USB', averageDailyUnits: 2, leadTimeDays: 4, onHand: 18, openPurchaseUnits: 0 },
        { sku: 'CASE-S', averageDailyUnits: 1, leadTimeDays: 7, onHand: 5, openPurchaseUnits: 1 },
      ],
    },
    expected: {
      recommendations: [
        { sku: 'CAB-2M', reorderPoint: 32, inventoryPosition: 26, orderUnits: 6, status: 'order' },
        { sku: 'ADP-USB', reorderPoint: 14, inventoryPosition: 18, orderUnits: 0, status: 'hold' },
        { sku: 'CASE-S', reorderPoint: 10, inventoryPosition: 6, orderUnits: 6, status: 'order' },
      ],
    },
  },
  {
    id: 'shipment-allocation', category: 'fulfillment', skill: 'shipment-allocation',
    prompt: 'Read input.json and save result.json with allocations, shortages, and remainingStock. Process service classes in priority order and retain input order within each class. For each line, inspect warehouses in the stated order. Do not split a line when one warehouse can fill it. If no single warehouse can fill it, take the most available units from the first warehouse with stock and record the remainder as a shortage. Update stock after each line. Include orderId, lines (sku, units, warehouse), and status in each allocation. Mark an order partial if any line is short, otherwise allocated. Each shortage has orderId, sku, and units. List allocations and shortages in processing order and preserve line order. Structure remainingStock like warehouses, including zero counts.',
    input: {
      rules: { priorityOrder: ['express', 'standard'], warehouseOrder: ['north', 'south'], doNotSplitLine: true },
      warehouses: { north: { 'MUG-BLUE': 2, 'MUG-WHITE': 2 }, south: { 'MUG-BLUE': 1, 'MUG-WHITE': 1 } },
      orders: [
        { id: 'O-17', service: 'standard', lines: [{ sku: 'MUG-BLUE', units: 2 }] },
        { id: 'O-18', service: 'express', lines: [{ sku: 'MUG-BLUE', units: 1 }, { sku: 'MUG-WHITE', units: 1 }] },
        { id: 'O-19', service: 'standard', lines: [{ sku: 'MUG-WHITE', units: 2 }] },
      ],
    },
    expected: {
      allocations: [
        { orderId: 'O-18', lines: [{ sku: 'MUG-BLUE', units: 1, warehouse: 'north' }, { sku: 'MUG-WHITE', units: 1, warehouse: 'north' }], status: 'allocated' },
        { orderId: 'O-17', lines: [{ sku: 'MUG-BLUE', units: 1, warehouse: 'north' }], status: 'partial' },
        { orderId: 'O-19', lines: [{ sku: 'MUG-WHITE', units: 1, warehouse: 'north' }], status: 'partial' },
      ],
      shortages: [{ orderId: 'O-17', sku: 'MUG-BLUE', units: 1 }, { orderId: 'O-19', sku: 'MUG-WHITE', units: 1 }],
      remainingStock: { north: { 'MUG-BLUE': 0, 'MUG-WHITE': 0 }, south: { 'MUG-BLUE': 1, 'MUG-WHITE': 1 } },
    },
  },
  {
    id: 'subscription-proration', category: 'billing-operations', skill: 'subscription-proration',
    prompt: 'Read input.json and save result.json with adjustments in account order and totalCreditCents. Use calendar days from periodStart inclusive to periodEndExclusive exclusive. For a creditable cancellation, count the cancellation date as the first unused day because chargeForCancellationDay is false. Credit is monthlyFeeCents times unusedDays divided by periodDays, rounded half-up to cents. If creditUnusedTime is false, return zero unused days and zero credit. Each adjustment has accountId, periodDays, unusedDays, creditCents, and reason. Use unused_time for credited accounts and policy_no_credit otherwise.',
    input: {
      policy: { periodStart: '2026-04-01', periodEndExclusive: '2026-05-01', chargeForCancellationDay: false, rounding: 'half-up-to-cent' },
      accounts: [
        { id: 'A-14', monthlyFeeCents: 3100, cancelEffective: '2026-04-11', creditUnusedTime: true },
        { id: 'A-15', monthlyFeeCents: 2400, cancelEffective: '2026-04-01', creditUnusedTime: true },
        { id: 'A-16', monthlyFeeCents: 1800, cancelEffective: '2026-04-20', creditUnusedTime: false },
      ],
    },
    expected: {
      adjustments: [
        { accountId: 'A-14', periodDays: 30, unusedDays: 20, creditCents: 2067, reason: 'unused_time' },
        { accountId: 'A-15', periodDays: 30, unusedDays: 30, creditCents: 2400, reason: 'unused_time' },
        { accountId: 'A-16', periodDays: 30, unusedDays: 0, creditCents: 0, reason: 'policy_no_credit' },
      ],
      totalCreditCents: 4467,
    },
  },
  {
    id: 'incident-timeline', category: 'incident-response', skill: 'incident-timeline',
    prompt: 'Read input.json and save result.json with timezone UTC, events, and duplicateCount. Apply incidentDate to clock-only timestamps. Convert each ISO-8601 offset to UTC with seconds and trailing Z. When enabled, deduplicate records with the same normalized instant, source, and event text. Exclude source IDs. Sort by UTC time, then source and event in ascending order. Each event has at, source, and event.',
    input: {
      incidentDate: '2026-02-12',
      records: [
        { time: '10:08+01:00', source: 'monitor', event: 'Error rate crossed 5%', id: 'e3' },
        { time: '09:08Z', source: 'on-call', event: 'Rollback started', id: 'e1' },
        { time: '10:08+01:00', source: 'monitor', event: 'Error rate crossed 5%', id: 'e2' },
        { time: '09:22Z', source: 'on-call', event: 'Error rate returned below 1%', id: 'e4' },
      ],
      policy: { deduplicateExactEvents: true, timezone: 'UTC' },
    },
    expected: {
      timezone: 'UTC',
      events: [
        { at: '2026-02-12T09:08:00Z', source: 'monitor', event: 'Error rate crossed 5%' },
        { at: '2026-02-12T09:08:00Z', source: 'on-call', event: 'Rollback started' },
        { at: '2026-02-12T09:22:00Z', source: 'on-call', event: 'Error rate returned below 1%' },
      ],
      duplicateCount: 1,
    },
  },
  {
    id: 'contact-cleanup', category: 'data-quality', skill: 'contact-cleanup',
    prompt: 'Read input.json and save result.json with contacts and mergedRecords. Trim and lowercase email addresses, group by normalized email, keep the newest record’s trimmed name and timestamp, merge unique tags from all records in ascending order, sort contacts by email, and count removed duplicate records. Each contact contains name, email, updatedAt, and tags. Do not invent missing fields.',
    input: {
      rules: { emailKey: 'lowercase-trimmed', keepNewestName: true, mergeTags: true, sortTags: true, sortContactsByEmail: true },
      contacts: [
        { name: '  Ana Silva ', email: 'ANA@Example.com ', updatedAt: '2026-01-03T10:00:00Z', tags: ['customer', 'pt'] },
        { name: 'Ana S.', email: 'ana@example.com', updatedAt: '2026-01-09T10:00:00Z', tags: ['newsletter'] },
        { name: 'Ben Wu', email: 'ben@example.com', updatedAt: '2026-01-04T08:30:00Z', tags: ['trial'] },
      ],
    },
    expected: {
      contacts: [
        { name: 'Ana S.', email: 'ana@example.com', updatedAt: '2026-01-09T10:00:00Z', tags: ['customer', 'newsletter', 'pt'] },
        { name: 'Ben Wu', email: 'ben@example.com', updatedAt: '2026-01-04T08:30:00Z', tags: ['trial'] },
      ],
      mergedRecords: 1,
    },
  },
  {
    id: 'variant-summary', category: 'product-analytics', skill: 'variant-summary',
    prompt: 'Read the variant counts in input.json and save result.json with rates, absoluteLift, relativeLift, and uncertainty. A rate is converted divided by assigned, rounded to four decimal places. Compare the second variant to the first: absolute lift is second rate minus first rate, and relative lift is absolute lift divided by the first rate, rounded to four decimals. Keep rate rows in input order with variant, converted, assigned, and rate. Do not infer statistical significance from aggregate counts. Use not_computed_insufficient_data when the supplied policy says uncertainty cannot be computed.',
    input: {
      metric: { numerator: 'converted', denominator: 'assigned', rateDecimals: 4, liftDecimals: 4 },
      variants: [
        { name: 'control', assigned: 500, converted: 40 },
        { name: 'compact-flow', assigned: 480, converted: 48 },
      ],
      uncertainty: { method: 'do-not-compute', reason: 'No variance or user-level records were supplied' },
    },
    expected: {
      rates: [{ variant: 'control', converted: 40, assigned: 500, rate: 0.08 }, { variant: 'compact-flow', converted: 48, assigned: 480, rate: 0.1 }],
      absoluteLift: 0.02,
      relativeLift: 0.25,
      uncertainty: 'not_computed_insufficient_data',
    },
  },
  {
    id: 'expense-review', category: 'finance-operations', skill: 'expense-review',
    prompt: 'Read input.json and save result.json with decisions in input order and approvedTotalCents. Reject later claims sharing the same merchant, date, and submitted amount as an earlier claim. Otherwise subtract non-reimbursable alcohol, then cap reimbursable meal cost at mealLimitCents. A receipt is required only when submitted amount is strictly above the threshold; reject when a required receipt is absent. Each decision has claimId, status, approvedCents, and reason. Use approved when the full eligible amount is reimbursed, reduced when policy removes part of a valid claim, and rejected for duplicate or missing required receipt. Use these exact reason codes in priority order: duplicate_claim for duplicates, missing_receipt for absent required receipts, alcohol_excluded when alcohol is removed, meal_limit for capped meals, within_limit_and_receipt_present for full reimbursement with receipt, and receipt_not_required_below_threshold for full reimbursement without receipt.',
    input: {
      policy: { mealLimitCents: 4500, receiptRequiredAboveCents: 2500, alcoholReimbursable: false, duplicateKey: ['merchant', 'date', 'amountCents'] },
      claims: [
        { id: 'C-1', employee: 'E-7', merchant: 'Harbor Cafe', date: '2026-03-02', amountCents: 3820, receipt: true, alcoholCents: 0 },
        { id: 'C-2', employee: 'E-8', merchant: 'Harbor Cafe', date: '2026-03-02', amountCents: 3820, receipt: true, alcoholCents: 0 },
        { id: 'C-3', employee: 'E-9', merchant: 'North Bar', date: '2026-03-03', amountCents: 5100, receipt: true, alcoholCents: 1200 },
        { id: 'C-4', employee: 'E-10', merchant: 'Corner Shop', date: '2026-03-04', amountCents: 1800, receipt: false, alcoholCents: 0 },
      ],
    },
    expected: {
      decisions: [
        { claimId: 'C-1', status: 'approved', approvedCents: 3820, reason: 'within_limit_and_receipt_present' },
        { claimId: 'C-2', status: 'rejected', approvedCents: 0, reason: 'duplicate_claim' },
        { claimId: 'C-3', status: 'reduced', approvedCents: 3900, reason: 'alcohol_excluded' },
        { claimId: 'C-4', status: 'approved', approvedCents: 1800, reason: 'receipt_not_required_below_threshold' },
      ],
      approvedTotalCents: 9520,
    },
  },
  {
    id: 'release-notes', category: 'software-delivery', skill: 'release-notes',
    prompt: 'Read input.json and save result.json with version and sections. Include customer-audience changes only. Put features in New, fixes and improvements in Improved, omit empty sections, order sections New then Improved, and sort items by area within each. Each section has title and items; each item has area and text. Preserve supplied text without adding claims.',
    input: {
      version: '2.4.0',
      changes: [
        { id: 'ch-1', type: 'feature', audience: 'customer', area: 'exports', text: 'Export reports as CSV' },
        { id: 'ch-2', type: 'fix', audience: 'customer', area: 'sync', text: 'Retry interrupted syncs automatically' },
        { id: 'ch-3', type: 'maintenance', audience: 'internal', area: 'build', text: 'Pin compiler image by digest' },
        { id: 'ch-4', type: 'fix', audience: 'customer', area: 'accessibility', text: 'Keep keyboard focus visible in dialogs' },
      ],
    },
    expected: {
      version: '2.4.0',
      sections: [
        { title: 'New', items: [{ area: 'exports', text: 'Export reports as CSV' }] },
        { title: 'Improved', items: [{ area: 'accessibility', text: 'Keep keyboard focus visible in dialogs' }, { area: 'sync', text: 'Retry interrupted syncs automatically' }] },
      ],
    },
  },
  {
    id: 'service-coverage', category: 'customer-operations', skill: 'service-coverage',
    prompt: 'Read input.json and save result.json with assignments and uncoveredSeats. Assign each agent at most once to a window whose language they speak. Maximize covered seats. Prefer agents who speak only the requested language over multilingual matches, then use ascending agent IDs to resolve ties. Preserve window order and sort agents within each window by ID. Assignments contain windowId and agentId. Uncovered seats contain windowId and language.',
    input: {
      rules: { preferExactLanguage: true, oneWindowPerAgent: true, minimizeUncoveredSeats: true, tieBreak: 'agent-id-ascending' },
      agents: [
        { id: 'A-3', languages: ['en', 'pt'] }, { id: 'A-1', languages: ['en'] }, { id: 'A-2', languages: ['pt', 'es'] }, { id: 'A-4', languages: ['es'] },
      ],
      windows: [
        { id: 'W-1', language: 'pt', seats: 1, start: '09:00', end: '12:00' },
        { id: 'W-2', language: 'en', seats: 2, start: '09:00', end: '12:00' },
        { id: 'W-3', language: 'es', seats: 1, start: '12:00', end: '15:00' },
      ],
    },
    expected: {
      assignments: [
        { windowId: 'W-1', agentId: 'A-2' },
        { windowId: 'W-2', agentId: 'A-1' },
        { windowId: 'W-2', agentId: 'A-3' },
        { windowId: 'W-3', agentId: 'A-4' },
      ],
      uncoveredSeats: [],
    },
  },
];

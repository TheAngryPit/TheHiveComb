---
name: inventory-reorder
description: Calculate replenishment recommendations from demand, lead time, safety stock, open orders, and pack-size rules.
---

# Replenishment

Read `input.json`. Save `result.json` with a `recommendations` array in the same order as `items`. Each row has `sku`, `reorderPoint`, `inventoryPosition`, `orderUnits`, and `status`.

For each item, calculate the reorder point as average daily units multiplied by lead time days plus average daily units multiplied by safety days. Inventory position is on-hand units plus open purchase units. If policy says to recommend only below the reorder point, hold items at or above it. Otherwise order enough to reach the reorder point. Round a positive order upward to the next whole pack. Never recommend a negative quantity.

Use `order` for a positive recommendation and `hold` for zero. Keep quantities as integers.

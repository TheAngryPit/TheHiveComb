---
name: shipment-allocation
description: Allocate order lines against multiple warehouse inventories while respecting service priority and line-splitting rules.
---

# Warehouse allocation

Read `input.json`. Save `result.json` with `allocations`, `shortages`, and `remainingStock`. Allocations contain `orderId`, `lines`, and `status`. Each line contains `sku`, `units`, and `warehouse`. Each shortage contains `orderId`, `sku`, and unfilled `units`.

Process service classes in the policy's priority order, preserving input order within a class. For each line, inspect warehouses in the stated order. If a line cannot be split, select the first single warehouse that can satisfy the full remaining quantity. If none can, allocate the greatest available quantity from the first warehouse with stock and record the rest as a shortage. Update inventory immediately before processing the next line.

Return allocations in processing order. Mark an order `partial` if any line is short, otherwise `allocated`. Return the final stock by warehouse and SKU, including zeroes.

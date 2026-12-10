---
name: run-threat-model
description: "Threat-model a feature or system at design time: assets, entry points, trust boundaries, likely attacks (STRIDE) and the mitigations to put into the plan. Use when there is a design doc or diagram but little or no code yet. Not for reviewing a finished code diff."
license: MIT
---

# Run threat model

## Steps

1. Draw the data flow and mark every trust boundary.
2. List the assets and who should and should not be able to reach each one.
3. Walk each entry point through STRIDE: spoofing, tampering, repudiation, information disclosure, denial of service, elevation of privilege.
4. Rank the threats by likelihood and impact.
5. Turn the top threats into design changes and tickets before building starts.

## Watch for

- Include the people and services you trust today; most damage crosses a boundary someone assumed was safe.
- A threat model nobody revisits goes stale. Note when to review it.

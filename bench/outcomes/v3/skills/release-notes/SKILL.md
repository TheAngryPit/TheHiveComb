---
name: release-notes
description: Turn categorized change records into concise customer-facing release notes while excluding internal maintenance.
---

# Customer release notes

Read `input.json`. Save `result.json` with `version` and `sections`. Each section contains `title` and `items`; each item contains `area` and `text`. Emit `New` before `Improved`, omitting empty sections.

Include only changes whose audience is `customer`. Exclude internal maintenance and implementation-only work. Group customer features under `New`. Group customer fixes and improvements under `Improved`. Within each section, sort by area ascending. Preserve the supplied text faithfully and avoid claiming broader benefits than it describes.

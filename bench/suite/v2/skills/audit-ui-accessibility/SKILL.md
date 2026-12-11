---
name: audit-ui-accessibility
description: "Audit a web page or component for accessibility problems: keyboard use, focus, labels, contrast and screen readers. Use when shipping UI that must work for people who do not use a mouse or cannot see the screen well."
license: MIT
---

# Audit ui accessibility

## Steps

1. Tab through the page with the keyboard only and note anything unreachable or with no visible focus.
2. Check that every control has an accessible name and every image has appropriate alt text.
3. Check color contrast of text and controls against the standard thresholds.
4. Run a screen reader over the main flow and note what it announces.
5. List the issues by severity, with the element and the fix.

## Watch for

- Automated tools find only a fraction of problems.
- ARIA used wrongly is worse than none.

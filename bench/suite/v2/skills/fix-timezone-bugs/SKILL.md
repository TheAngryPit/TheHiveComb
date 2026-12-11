---
name: fix-timezone-bugs
description: "Find and fix bugs caused by time zones, daylight saving and mixed local and UTC timestamps. Use when dates are off by hours or a day, events run twice or not at all around clock changes, or reports disagree by region."
license: MIT
---

# Fix timezone bugs

## Steps

1. Write down what is stored, what is displayed, and what each step assumes the zone is.
2. Store instants in UTC and keep the user's zone as a separate field.
3. Convert at the edges only, using a zone database, never a fixed offset.
4. Test with a date just before and after a clock change and a zone with a half-hour offset.
5. Check scheduled jobs: say which zone the cron expression means.

## Watch for

- A date without a time is not midnight.
- Do not parse or format dates by hand.

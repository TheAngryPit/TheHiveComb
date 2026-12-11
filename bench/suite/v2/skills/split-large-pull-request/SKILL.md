---
name: split-large-pull-request
description: "Break a large pull request into a sequence of small ones that each build, pass tests and can be reviewed on their own: mechanical changes first, then the behavior change, then cleanup. Use when a branch is too big to review or reviewers have stalled on it. Not for writing the description of a branch as it stands."
license: MIT
---

# Split large pull request

## Steps

1. Sort the diff into themes: renames, refactors, new code, the behavior change, tests.
2. Order them so each slice depends only on the slices before it.
3. Build a branch per slice from the original work, with cherry-picks or path checkouts.
4. Make each slice green on its own.
5. Open them as a stack, link them, and say in which order to review and merge.

## Watch for

- A slice that does not build on its own just moves the review problem.
- Keep the big mechanical rename in its own pull request; it reviews in seconds there.

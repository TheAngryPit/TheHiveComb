---
name: write-pr-description
description: "Turn a branch's diff and commit log into a pull request description a reviewer can act on: what changed, why, how it was tested and what to look at. Use when a change is ready to open and has no description yet."
license: MIT
---

# Write pr description

## Steps

1. Read the full diff, not only the commit messages, and group the changes by purpose.
2. Open with one sentence on the problem, then one on the approach.
3. List anything surprising: a moved file, a changed default, a deleted test.
4. State exactly how you verified it and what you did not verify.
5. Point the reviewer at the two or three files that carry the real change.

## Watch for

- Do not paste the commit list as the description.
- Never claim tests passed that you did not run.

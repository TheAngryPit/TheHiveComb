---
name: bisect-regression
description: "Find the exact commit that introduced a regression with git bisect and a small reproduction script. Use when something used to work and now does not, and the range of suspect commits is large."
license: MIT
---

# Bisect regression

## Steps

1. Write a script that exits zero when the behavior is good and non-zero when bad, and test it on both ends.
2. Pick a known good commit and a known bad commit.
3. Run bisect with the script and let it finish.
4. Read the culprit commit and confirm by reverting it on a scratch branch.
5. Report the commit, why it broke things, and a proposed fix.

## Watch for

- Skip commits that do not build rather than guessing.
- Flaky scripts give wrong answers; make it deterministic first.

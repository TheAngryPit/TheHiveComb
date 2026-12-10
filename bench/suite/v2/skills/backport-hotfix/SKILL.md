---
name: backport-hotfix
description: "Move a fix from the main branch onto an older release branch safely and cut a patch release from it. Use when a bug in a shipped version must be fixed without taking everything that has landed since."
license: MIT
---

# Backport hotfix

## Steps

1. Find the merged commit or commits that contain the fix and nothing else.
2. Check out the release branch and cherry-pick them in order, resolving conflicts toward the old code's shape.
3. Run the release branch's own test suite, not main's.
4. Bump the patch version on the release branch and tag it.
5. Open a note on the original issue saying which versions carry the fix.

## Watch for

- If the fix needs a refactor that main already has, say so rather than hand-porting half of it.
- Do not merge the release branch back into main.

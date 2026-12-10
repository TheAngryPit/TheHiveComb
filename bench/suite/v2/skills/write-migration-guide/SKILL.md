---
name: write-migration-guide
description: "Write the upgrade guide for people who use your library, SDK, CLI or API and must move to your new major version: each breaking change, why it changed and the exact edit to make. Use when you maintain the thing and the breaking changes are already decided. Not for judging whether a change breaks consumers, and not for upgrading a dependency you use."
license: MIT
---

# Write migration guide

## Steps

1. List every breaking change from the diff and the changelog.
2. For each one, show the old code, the new code and one sentence on why.
3. Order the changes by how many users will hit them, and point to any codemod.
4. Add a checklist and a section on gradual adoption: compatibility flags, deprecated aliases, how long the old version gets fixes.
5. Test the guide by upgrading a real sample project using only the guide.

## Watch for

- Do not bury a breaking change in a list of new features.
- Every step must be something the reader can do, not a description of what changed internally.

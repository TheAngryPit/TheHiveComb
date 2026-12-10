---
name: write-changelog-entry
description: "Add one entry to an existing CHANGELOG.md in keep-a-changelog style for a single change, under the right heading and version. Use when a pull request needs its line in the changelog, not a full release write-up."
license: MIT
---

# Write changelog entry

## Steps

1. Open the changelog and find the Unreleased section; create it if it is missing.
2. Choose the heading: Added, Changed, Deprecated, Removed, Fixed or Security.
3. Write one imperative line that says what changed for the user, with the PR number.
4. Keep entries sorted the way the file already sorts them.

## Watch for

- One change gets one line; do not summarize the whole release here.
- Match the existing tone and tense of the file.

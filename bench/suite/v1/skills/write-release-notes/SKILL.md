---
name: write-release-notes
description: "Write the human-facing notes for a release from the merged pull requests: what users can now do, what changed for them and what they must do to upgrade. Use when a version is out or about to go out and users need to know what is in it."
license: MIT
---

# Write release notes

## Steps

1. Collect the merged pull requests and issues since the last release.
2. Group them by what a user feels: new, improved, fixed, and breaking.
3. Write each item from the user's side, in a sentence, naming the feature rather than the internal module.
4. Put upgrade steps and breaking changes first, with the exact command or setting to change.
5. Thank outside contributors by name.

## Watch for

- Internal refactors do not belong unless they change behavior.
- Do not promise dates for things that are not shipped.

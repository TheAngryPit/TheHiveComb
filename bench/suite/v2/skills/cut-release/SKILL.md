---
name: cut-release
description: "Run the mechanical steps of shipping a version: choose the version number, update version files, tag, build artifacts and publish. Use when someone says it is time to ship, tag or publish a new version of a package or app."
license: MIT
---

# Cut release

## Steps

1. Confirm the main branch is green and the working tree is clean.
2. Pick the next version from the changes since the last tag: breaking is major, features are minor, fixes are patch.
3. Update every file that carries the version and the lockfile if it records it.
4. Commit, tag with a leading v, and push the tag only after the build from that tag succeeds.
5. Publish, then install the published artifact in a clean directory and run it once.

## Watch for

- Never move or reuse a tag that has been pushed.
- Publishing is not undoable on most registries; check twice first.

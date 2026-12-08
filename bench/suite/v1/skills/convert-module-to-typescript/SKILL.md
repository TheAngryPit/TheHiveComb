---
name: convert-module-to-typescript
description: "Convert a JavaScript module to TypeScript one file at a time without breaking the build: rename, type the boundaries, tighten gradually. Use when a project is adopting types or a single module needs them."
license: MIT
---

# Convert module to typescript

## Steps

1. Enable allowJs and checkJs only for the module you are converting if the project is mixed.
2. Rename the file and fix what the compiler reports, starting with the exported signatures.
3. Replace any with real types at boundaries; use unknown plus a guard for data from outside.
4. Add types for the shapes that cross module lines before the ones used inside one function.
5. Run the existing tests unchanged to prove behavior did not move.

## Watch for

- Do not rewrite logic while converting.
- A cast to silence an error hides the bug the type was about to show.

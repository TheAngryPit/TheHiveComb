---
name: symbolicate-crash-report
description: "Turn an unreadable crash report into real file names and line numbers: apply source maps to minified JavaScript, or dSYM and ProGuard mappings to native and mobile crashes. Use when a stack trace shows minified names, memory addresses or obfuscated frames. Not for explaining a stack trace that is already readable."
license: MIT
---

# Symbolicate crash report

## Steps

1. Identify the exact build: version, commit and platform.
2. Find the matching source maps, dSYM files or mapping files for that build.
3. Symbolicate with the right tool: a source map tool, atos, retrace, or an upload to the crash service.
4. Check that the frames now point at real code that exists at that commit.
5. Make the build pipeline upload symbols automatically, so the next report arrives readable.

## Watch for

- Symbols from a different build give confident but wrong line numbers.
- Do not serve source maps publicly unless you mean to publish your source.

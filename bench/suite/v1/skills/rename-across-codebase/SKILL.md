---
name: rename-across-codebase
description: "Rename a function, type, file, config key or concept everywhere it appears, including docs, tests, scripts and string references. Use when a name is wrong or misleading and has spread through many files."
license: MIT
---

# Rename across codebase

## Steps

1. Search for the old name in every form: camelCase, snake_case, kebab-case, plural and inside strings.
2. Use the language server or a codemod for symbol renames, and a reviewed search-and-replace for the rest.
3. Rename files and directories in a separate commit so history follows them.
4. Keep a deprecated alias for public names, with a removal date.
5. Search again for the old name and explain every remaining hit.

## Watch for

- Do not touch generated files or vendored code.
- Config keys read by other services need a coordinated change.

---
name: tighten-typescript-strictness
description: "Turn on stricter TypeScript settings in a codebase that is already TypeScript (strict, noImplicitAny, strictNullChecks, noUncheckedIndexedAccess) one flag and one folder at a time, and drive out `any`. Use when the code is typed but the types are loose. Not for converting JavaScript files to TypeScript."
license: MIT
---

# Tighten TypeScript strictness

## Steps

1. Count the errors each flag would add with tsc, and start with the cheapest flag.
2. Enable it per folder, using project references or a baseline file of known errors.
3. Fix errors by narrowing types and adding guards, not with casts, `any` or non-null assertions.
4. Add a lint rule so new `any` and new non-null assertions fail CI.
5. Shrink the baseline as folders become clean, and delete it at zero.

## Watch for

- A cast that silences an error hides the bug the flag was meant to find.
- Do not land one giant fix-everything pull request; nobody can review it.

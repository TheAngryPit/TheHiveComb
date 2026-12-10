---
name: reproduce-bug-report
description: "Turn a vague bug report into a minimal, reliable reproduction with exact steps, versions and expected versus actual results. Use when an issue comes in that nobody on the team has reproduced yet."
license: MIT
---

# Reproduce bug report

## Steps

1. List what the reporter gave you and what is missing: version, platform, data, steps.
2. Try the steps as written on the reported version and note exactly what happens.
3. Strip away everything that is not needed until the bug still happens with the least setup.
4. Write the steps, the expected result and the actual result, with logs.
5. Turn the reproduction into a failing test if the project has a place for it.

## Watch for

- Ask for the missing information once, with specific questions.
- If you cannot reproduce it, say what you tried.

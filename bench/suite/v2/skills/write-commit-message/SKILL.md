---
name: write-commit-message
description: "Write a clear commit message for a staged change: a short imperative subject and a body that explains why. Use when committing and the message should help a future reader."
license: MIT
---

# Write commit message

## Steps

1. Read the staged diff and decide what the one change is; if there are two, suggest splitting.
2. Write a subject of about fifty characters in the imperative mood.
3. In the body, explain why the change is needed and anything non-obvious about how.
4. Reference the issue or ticket the way the project does.
5. Check the message against the project's own convention.

## Watch for

- Do not describe the diff line by line.
- Do not write 'fixes' without saying what.

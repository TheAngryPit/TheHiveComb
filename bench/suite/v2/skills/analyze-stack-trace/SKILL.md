---
name: analyze-stack-trace
description: "Read a stack trace or crash log, find the frame that matters and explain the likely cause. Use when someone pastes an exception or crash output and asks what it means."
license: MIT
---

# Analyze stack trace

## Steps

1. Read the error type and message first; they are usually the best clue.
2. Skip framework frames and find the first frame in the project's own code.
3. Open that line and the function around it and check what could be null, empty or out of range.
4. If there is a chain of causes, read from the innermost one outward.
5. Give the most likely cause, how to confirm it, and the smallest fix.

## Watch for

- Minified traces need source maps first.
- Do not guess at code you have not seen.

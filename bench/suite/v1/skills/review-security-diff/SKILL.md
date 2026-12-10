---
name: review-security-diff
description: "Security-focused review of a code diff: authorization gaps, injection, unsafe deserialization, leaked secrets and weak crypto. Use when a change touches login, permissions, user input, file upload or anything that handles credentials."
license: MIT
---

# Review security diff

## Steps

1. List every place the diff accepts input from outside the process.
2. For each, follow the value to where it is used and check it is validated, escaped or parameterized.
3. Check that every new endpoint or action verifies who is calling and what they may do.
4. Search the diff and its tests for tokens, keys, passwords and URLs with credentials in them.
5. Report findings with severity, the exact line, and a concrete fix.

## Watch for

- Authentication is not authorization; check both.
- Do not mark a finding critical without a plausible attack path.

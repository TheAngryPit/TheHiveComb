---
name: write-operations-runbook
description: "Write a runbook an on-call engineer can follow at 3 a.m. for a specific operational task or failure: symptoms, checks, exact commands, and when to escalate. Use when a recurring ops procedure lives only in someone's head."
license: MIT
---

# Write operations runbook

## Steps

1. Start with the symptoms and the alert that points here.
2. Write numbered steps, each one a single action with the exact command and the expected output.
3. Add a branch for each way a step can fail, and where it leads.
4. End with the verification step and who to call if it did not work.
5. Have someone who did not write it run it on a staging system.

## Watch for

- Do not write 'check the logs' without saying which and what to look for.
- Commands with side effects need a warning before them.

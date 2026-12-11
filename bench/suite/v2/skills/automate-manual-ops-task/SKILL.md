---
name: automate-manual-ops-task
description: "Replace a recurring manual operations chore with a script or scheduled job that does it safely: idempotent steps, built-in checks, a dry run and an alert when it fails. Use when someone repeats the same restart, cleanup or renewal by hand and the goal is that nobody has to. Not for writing instructions for a person to follow."
license: MIT
---

# Automate manual ops task

## Steps

1. Write down the manual steps exactly, including the checks the person makes along the way.
2. Turn each step into an idempotent command and each check into an assertion that stops the run.
3. Add a dry-run mode and clear logs.
4. Trigger it on a schedule, or from the alert that used to page a human.
5. Page a human only when the automation fails, and keep the manual fallback written down.

## Watch for

- Automating a step nobody understands makes the failure harder to see. Understand it first.
- Give the job the least access it needs, not the admin's login.

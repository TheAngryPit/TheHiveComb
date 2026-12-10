---
name: roll-back-deploy
description: "Undo a bad production deploy quickly and safely: decide between rollback and fix-forward, restore the previous version, and check that data written in between is still valid. Use when a release is hurting users right now."
license: MIT
---

# Roll back deploy

## Steps

1. State what is broken and since when; if a rollback will not fix it, stop and fix forward.
2. Identify the last known good version and confirm its artifact still exists.
3. Check whether the bad version ran a migration or wrote data the old version cannot read.
4. Roll back, then watch the same error and traffic graphs that showed the problem.
5. Freeze further deploys until the cause is written down.

## Watch for

- A rollback that strands new data is a second incident.
- Tell the people on call before you press the button.

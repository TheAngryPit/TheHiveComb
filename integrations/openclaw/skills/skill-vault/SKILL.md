---
name: skill-vault
description: Check local team instructions before giving work advice, including diagnosis, drafting and planning, when no native skill fits. Also use for missing named skills.
---

# Skill vault

Use a matching native skill first. Search for team instructions when diagnosing symptoms or doing work, including a draft or first step. Skip chat, simple facts and arithmetic. Do not read when the user prohibits tools or reading. Read-only lookup does not run the procedure or make changes.

For a named skill use its native shortcut or `vault_load` by exact name. Report a miss without substituting. Otherwise `vault_search` with short task category terms and a relevant synonym in the user's language. Load a clearly matching result with `vault_load` by handle and follow its body. Use `vault_read` for companion files. Say which skill you loaded. Load another only for a separate part of the task.

For deferred tools use the host's discovery mechanism. For counts use `vault_usage` and state that only vault skills are included. Follow `next` on a miss or invalid request. If the gateway is unreachable, report it once. Respect normal permissions and approvals before taking action.

---
name: skill-vault
description: Find missing team procedures for work such as diagnosis, drafting and planning. Skip self-contained questions and procedures already supplied.
---

# Skill vault

Use matching native skills first. For a named skill use its shortcut or exact `vault_load`. Report a miss without substituting.

For the current request, use a complete preloaded skill directly without searching or loading it again. A requested response format alone does not require a procedure. For work requiring a missing, partial or different procedure, search before answering or asking for missing inputs. Include diagnosis, reviews, drafts, replies for others and first-step plans. Planning permits read-only lookup, never execution. Skip casual chat, greetings, simple facts and arithmetic. Respect requests to avoid tools or reads.

If deferred, discover `vault_search` and `vault_load` together. Search with category nouns in the user's language plus an English synonym. Load a clear match by handle, name it and follow its body. Load another only for a separate task. Use `vault_read` for files and `vault_usage` for vault-only counts. Follow `next` on failure. Report an unreachable gateway once. Respect permissions and approvals.

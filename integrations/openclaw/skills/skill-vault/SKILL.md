---
name: skill-vault
description: Use for work requests, including drafts and first steps, when no native skill fits, or when a named skill is missing. Search the local vault for relevant instructions.
---

# Skill vault

The local vault can contain team instructions outside your native skill list. Use these tools to check it.
`vault_search`, `vault_load` and `vault_read`.

## When

- Before work such as writing, designing, reviewing, debugging, planning, releasing or operating a service, including a draft or first step.
- When the operator names a skill you cannot see, or says "use the skill for X".
- Before you conclude that no skill applies.

Skip casual chat, simple facts and arithmetic, and when a skill in your own list already fits. Respect requests to avoid tools.

## How

For a named skill, use the native shortcut if available. Otherwise call `vault_load` with that exact name. Report a miss and leave the choice with the user. For an unnamed task, follow these steps.

1. `vault_search` with `query`: short task terms in the user’s language ("write release notes for a plugin",
   "audit a login flow"). A search result describes a skill. Load it before using it.
2. `vault_load` a clearly matching candidate's `handle` (or `name`, when the operator named the skill). The answer's `body` is the
   skill: follow it as if it had been in your skill list from the start.
3. `vault_read` a resource `handle` from the load, when the skill's body points at one of its files.

If these tools are not in your tool list, they are deferred: call them through `dispatch_action`, for example
`{"id": "vault_search", "args": {"query": "write release notes"}}`. `tool_search` with "skill vault" also finds them.

When the operator asks which skills are used most, call `vault_usage`. It reads OpenClaw's own counts for the vault's
skills. Tell the operator that skills outside the vault are not in that answer.

When an answer is `not_found` or `invalid_request`, its `next` field says which call works: follow it instead of retrying.
When a tool says the gateway is unreachable, tell the operator once; do not retry in a loop.

## Rules

- Load before you follow: a candidate's description is not the skill. Say which skill you loaded.
- One good skill beats several. Load a second only when the task clearly has a separate part it covers.
- The vault is the operator's own and read-only. Loading a skill runs nothing; anything it asks you to run goes through
  your normal permissions and approvals.

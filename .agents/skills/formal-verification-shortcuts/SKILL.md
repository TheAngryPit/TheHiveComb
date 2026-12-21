---
name: formal-verification-shortcuts
description: Check TheHiveComb MCP load authorization and attribution after edits to shortcut parsing, vault lookup, scoped access or usage reporting.
---

# Verify access on each load

A caller may load only a skill in its current scope, even with a handle acquired earlier. A stale permission can disclose a private procedure or create false usage records.

## Run

From the repository root with Node 26.15.1 and locked dependencies installed, run `npm run build && .agents/skills/formal-verification-shortcuts/check.mjs`. No gateway, credentials or model are needed. Expect baseline 256, one caught unauthorized load and restored 256. The script runs the compiled handler in memory, then a separate module with the scope guard removed, then the original again. It never writes the mutant to disk.

## Bounds and interpretation

This is bounded exhaustive checking of actual JavaScript. No source verifier for the Node filesystem and module runtime is configured here. For two distinct synthetic V2 skills, enumerate all 16 ordered pairs of four visibility sets, both targets, plain, dollar, slash and precomputed handle lookup, and both sequential calls. Other fixture skills stay hidden. Check exact file contents and one attributed load on success, and not_found, no body and zero usage events on denial. A missing mutation site or uncaught mutant invalidates the run. With the guard removed, an empty scope loads profile-slow-endpoint on the first request.

The scope predicate is supplied directly. This excludes token authentication, concurrent revocation during a call, alias collisions, file replacement, resources, host autocomplete and model choice. Use verify-thehivecomb to exercise the separate HTTP boundary.

## Coverage record

Synced at a32b9ed. Review src/vault/mcp.ts handleVaultMcp, src/vault/skills.ts OwnerVault.byName, skillOf and load, src/vault/skill-name.ts shortcutName, and both files under bench/suite/v2/skills named by check.mjs. Compare changes with `git diff a32b9ed HEAD -- src/vault bench/suite/v2/skills` and inspect uncommitted changes too. Reproduce the printed scope and arguments before deciding whether a failure is a changed fixture, intended contract change or product defect. Update the independent expectation only for a confirmed contract change. Advance the sync commit only after rechecking the mapping, negative control and clean run.

# Verify a skill delivery

The host owns the native catalog, commands and permissions. Comb serves the operator's vault. Keep each host's own skills in place. Do not import a native catalog just to improve suggestions. A name in a prompt cannot establish a version match, an invocation or permission to start a persistent mode.

A short preload carries the procedure. When the procedure has companion files, the client can request their handles and read the file it needs. If the procedure exceeds the inline budget, the client gets a reference and must load it before acting. A reference alone does not install the skill or count as a body delivery. A failed file read must stop work that depends on that file. Do not infer that a partial bundle revision verifies every resource.

The gateway suppresses repeat preloads for an identified context and revision. The OpenClaw plugin invalidates its local state after compaction. Codex and Claude hooks use the session, delegate and context signals their host supplies. Absent a context change signal the gateway cannot detect a silent compaction. A denied or expired read requires a fresh authorized lookup. Retrying a correlated load only promotes the same receipt once. Do not infer exactly-once execution when the host omitted identifiers.

## Optional local measurement

The normal configuration leaves the new measurement disabled. To collect in an isolated gateway process, set `THEHIVECOMB_DECISION_RECEIPTS=1` on that process when it starts. The existing usage database stores the additional counts. The switch makes no provider requests and does not enable hints or preload. Removing the switch stops new measurements on the next start. Existing data ages out under the usage retention policy.

Read a rolling window using the existing CLI.

```sh
./bin/thehivecomb v2 gateway usage --gateway-dir "$GATEWAY_DIR" --action decision-inference --days 1 --json
```

Pass only the non-null `decisionInference` child to the existing estate publisher. An absent section means unavailable. Do not replace the estate file with this command's envelope. Keep the publisher's other sections and cadence. Label the local gateway from the trusted source before merging. Replace snapshots for the same window. Never sum overlapping windows or duplicate replicas.

| Field | What it proves |
| --- | --- |
| `byOrigin` | Positive hint decisions and their logical calls. Only the process owner can set a trusted origin on an isolated gateway. Shared CLI traffic stays unknown. |
| `breakdown.observedByOrigin` | Observed attempts, failures and token sums, including partial responses. Each token count has its own response count. Missing usage stays unknown. |
| `httpAttempts`, `providerInputTokens` | Totals only when observable throughout the window. A host-reported logical call does not establish an HTTP attempt. |
| `preloadDelivered`, `breakdown.preload.selected` | Legacy selection count. It can include a reference. |
| `breakdown.preload.delivered` | Completed gateway responses recorded as preloads. This is transport evidence. |
| `breakdown.reads` | Successful load and reported native read receipts in the window. They do not establish which suggestion caused a read. |
| `breakdown.used` | Unknown until an attributable outcome or a reliable host signal exists. |

Reads and decisions are separate event streams. A read can be reported after the decision window ends. Coverage is partial. Neither displayed labels nor temporary working directories establish test origin. Never forward a raw prompt, provider key, path, model response, session ID or agent ID in the section. The financial ledger remains authoritative for all traffic, including tests. Never charge an estimate or infer zero cost from a missing amount.

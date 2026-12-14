# Shadow ranking

Run the local read-only comparison with an enrolled harness ID:

```sh
thehivecomb v2 gateway shadow --gateway-dir "$GATEWAY_DIR" --harness-id "$HARNESS_ID" --json
```

The report compares the existing same-harness usage score with a revision-aware shadow. It reads the local `usage.sqlite` through SQLite's read-only mode and never changes ranking, settings, or receipts. It includes revisions whose instructions were fully delivered with a complete revision hash and whose matching harness run has a finish receipt. A finish receipt establishes that the harness ended the run. It does not establish that the task succeeded.

Each distinct host, harness, agent, session, run, skill and revision receives one point, decayed with the existing 14-day half-life over the same 90-day window. Several skills used in one run each receive credit, with no 60-second replacement penalty. Repeated activations of the same skill revision in that run count once. The result shows scores and ranks per revision, plus an aggregate per skill for comparison with the existing rank.

`shadow.counts` accounts for in-window receipts excluded for undelivered content, incomplete or unknown revision, missing run ID, or no matching run-finish receipt. It also reports duplicate activations collapsed to one run-level credit. Queries always filter to the supplied harness ID. Old usage schemas return `shadow_unavailable`; missing databases return `no_usage_yet`.

The report is exploratory. It does not change the live ranking formula. Compare task success and relevance separately before considering a ranking change.

# Large skill libraries and preload

The optional gateway preload sends one Jev request containing visible skill descriptions, then includes one selected `SKILL.md` in the hint response when the router is sufficiently certain. The TypeSafe choice request is capped at 200 skills.

For libraries larger than 200, preload keeps its existing safe behavior unless the operator explicitly enables metadata shortlisting:

```sh
thehivecomb v2 gateway preload --gateway-dir "$GATEWAY_DIR" --json --action set --key-file /absolute/path/to/typesafe.key --shortlist
```

With `--shortlist`, the gateway ranks only the skills already visible to that harness, using the request text and each visible skill's name and description. It sends at most 200 matching descriptions in the same single Jev call. The skill body is read only after the router selects an allowed candidate. The setting is stored as `shortlist: true` in the gateway's private `preload.json`; without it, oversized libraries still return `too_many_skills` and send no request.

Shortlisting fails closed when no non-stopword metadata matches or when equal scores straddle the 200-item boundary. In either case preload sends no request and the normal harness hint path continues. Results can be approximate: a skill whose name and description share no meaningful words with the request will not be considered. Libraries with 200 or fewer visible skills retain their prior request and ordering, whether or not shortlisting is enabled.

The shortlist is calculated after harness visibility and permission filtering. It does not expand the skills a router may choose, add a model call, or make preload opt-in automatically. Preload remains off unless its existing `preload.json` configuration has been explicitly set.

## Repeated requests

With shortlisting enabled and more than 200 visible skills, the gateway keeps one in-memory index of names, descriptions and word positions. Rust ranks matches against the current visible list. Every request still checks permissions. The index cannot supply a skill body or reuse a decision.

A change of vault, harness, agent, visible folders or skill revisions retires the previous view when the gateway next observes that change while preparing a hint. The existing vault refresh interval still applies to newly added folders. The gateway also checks the ordered names and descriptions before using the index. Retired indexes cannot be refilled by pending requests. The slot expires after 60 seconds and clears when the gateway closes. Changing views frequently can reduce the benefit.

The index has a 2 MiB estimated storage budget. This is an accounting limit on retained data, not a limit on process memory. If the view exceeds it, Rust ranks the complete visible metadata as before. No entries are dropped to fit. There is no new file, provider call or setting. The separate decision cache still requires `--reuse`.

## Compact cloud requests

Append `--compact` to the usual `preload --action set` command to keep full descriptions in state and repeat only the names in both choice lists. The router receives the same eligible skills and uses the same decision thresholds. This still sends the request and visible descriptions to the configured endpoint. To roll back, repeat the set command with the same key, model, base URL and shortlist settings, omitting `--compact`. Setting configuration replaces the previous settings. Existing installations remain unchanged.

## Optional progressive delivery

Add `--progressive` to an existing `v2 gateway preload --action set` command, keeping the key file, endpoint, model and any existing shortlist option. It enables compact choice lists and provides up to 20 detailed descriptions among the admitted candidates. Other choices retain a summary and explicit exclusions. The same 200-option limit applies. Add `--portuguese` alongside progressive to expand Portuguese search terms locally. Only the original submitted request goes to the configured router. No draft text is observed.

Add `--reuse` to reuse positive preload decisions in the gateway process for up to 60 seconds, across sessions within the same harness and agent view. Up to 128 entries hold scores and names. The lookup hashes the exact request, configuration, credential, visible skill handles and supplied history. Skill bodies are read separately and checked before delivery. Reused decisions are marked `cached: true` in `preload.jsonl`. A positive hit reports zero calls. A repeated skill in the same session can still be suppressed by normal delivery rules. Restarting clears the cache.

To roll back, reapply the previous set command without these options. All three are off by default. This is an opt-in trial. The local replay does not measure live model latency or validate real Portuguese decisions.

With `--codex --reuse`, the Codex hook also reuses a confident rejection for the same request. The window is 10 minutes when you pin a version such as `--model jev-1.16.0` and the provider confirms that exact version. Aliases such as `jev-latest`, missing versions and mismatches keep the 60-second window. Hits do not extend either window. Both kinds of decision share the 128-entry limit. The first request still waits for Jev. Only an exact repeat can skip the call.

Both choice votes must cover every candidate with valid probabilities and the fit probability must be below 0.3. Requests at the 4,000-character limit may have been truncated, so the gateway skips rejection reuse for them. Ambiguous choices and errors are never saved. A changed request still goes through routing. To disable reuse, repeat the set command with your other flags and omit `--reuse`. This stops lookups immediately. Restart the gateway to clear existing entries before re-enabling reuse.

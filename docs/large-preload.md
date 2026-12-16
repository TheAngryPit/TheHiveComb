# Large skill libraries and preload

The optional gateway preload sends one Jev request containing visible skill descriptions, then includes one selected `SKILL.md` in the hint response when the router is sufficiently certain. The TypeSafe choice request is capped at 200 skills.

For libraries larger than 200, preload keeps its existing safe behavior unless the operator explicitly enables metadata shortlisting:

```sh
thehivecomb v2 gateway preload --gateway-dir "$GATEWAY_DIR" --json --action set --key-file /absolute/path/to/typesafe.key --shortlist
```

With `--shortlist`, the gateway ranks only the skills already visible to that harness, using the request text and each visible skill's name and description. It sends at most 200 matching descriptions in the same single Jev call. The skill body is read only after the router selects an allowed candidate. The setting is stored as `shortlist: true` in the gateway's private `preload.json`; without it, oversized libraries still return `too_many_skills` and send no request.

Shortlisting fails closed when no non-stopword metadata matches or when equal scores straddle the 200-item boundary. In either case preload sends no request and the normal harness hint path continues. Results can be approximate: a skill whose name and description share no meaningful words with the request will not be considered. Libraries with 200 or fewer visible skills retain their prior request and ordering, whether or not shortlisting is enabled.

The shortlist is calculated after harness visibility and permission filtering. It does not expand the skills a router may choose, add a model call, or make preload opt-in automatically. Preload remains off unless its existing `preload.json` configuration has been explicitly set.

## Compact cloud requests

Append `--compact` to the usual `preload --action set` command to keep full descriptions in state and repeat only the names in both choice lists. The router receives the same eligible skills and uses the same decision thresholds. This still sends the request and visible descriptions to the configured endpoint. To roll back, repeat the set command with the same key, model, base URL and shortlist settings, omitting `--compact`. Setting configuration replaces the previous settings. Existing installations remain unchanged.

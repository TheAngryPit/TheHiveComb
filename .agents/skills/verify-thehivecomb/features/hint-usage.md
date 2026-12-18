# Hint records and stats

An agent host's router plugin asks the gateway for a hint about which skill fits a message, and reports what it decided (hint, search, quiet or skipped). The operator reads how those decisions went with `hint --action stats`. With no hint key configured the gateway says so and calls no model; the decisions a plugin records on its own still land in the store.

## Sub-features

- A completed run can be replayed without inventing a skill activation.
- Shadow ranking reports the current and experimental scores for one harness.

- `hint-show` reports `hint_not_configured` when no key is set.
- `hint-unavailable` answers the MCP method `theangryskills/hint` with status `unavailable` and reason `hint_not_configured`, and calls no model.
- `hint-record` stores a decision sent through `theangryskills/hint_record` with action `hint`, `search`, `quiet` or `skipped`, and rejects any other action as `invalid_request` / `action_required`.
- `hint-stats` counts skipped turns separately. For the selected window and filters, `loads_by_action.hint` counts hints followed by any load and `outcomes.followed` counts exact matches. Missing counts mean zero. `observed_ms` spans the first and last decisions and excludes skipped turns.

## How to get to it (user POV)

- The operator reads results with `thehivecomb v2 gateway hint --gateway-dir <dir> --action show|stats --json`. A router plugin sends `theangryskills/hint` and `theangryskills/hint_record` to the gateway with its token.
- Configuring a model for hints (`hint --action set`) is an operator step that points at a hosted model; this skill does not drive it.

## Driving it with control.mjs

Preconditions:

- `$C doctor` exits 0 for a live run, and no hint key was set on it.

- **Whole journey.** Run `$C drive hint-usage`. Nine steps print `PASS`; evidence is in `evidence/hint-usage/`.
- **Not configured.** `$C gw hint --action show` answers `reason` `hint_not_configured` and `hint` null.
- **Hint with no key.** `$C rpc theangryskills/hint '{"message":"polish my landing page"}'` answers `status` `unavailable`, `reason` `hint_not_configured`.
- **Record.** `$C rpc theangryskills/hint_record '{"action":"skipped","rubric_version":"verify-1"}'` answers `status` `ok`. Repeat with `{"action":"hint","skill":"verify-landing-typography"}`, `search` and `quiet`.
- **Reject.** `$C rpc theangryskills/hint_record '{"action":"bogus"}'` answers `invalid_request` with `reason` `action_required`.
- **Second view.** `$C gw hint --action stats` before and after: `skipped` rose by 1, `decisions` rose by 3, and the rejected record added nothing. The journey compares deltas, so earlier runs against the same gateway do not break it.
- **Replay.** The driver checks that a new run is absent, sends `theangryskills/run_finished`, then runs `thehivecomb v2 gateway replay` with that harness and run. Expect a matching completion and no activations.
- **Shadow.** The driver calls `thehivecomb v2 gateway shadow` for the same harness. Expect `shadow_ranked` with current rows and a comparison. This does not establish a ranking improvement.
- **Proof.** Quote `evidence/hint-usage/06-record-invalid.json`, `07-stats-after.json`, `08-finished-without-load.json` and `09-shadow.json`.

## Gotchas

- This journey sends records directly to the gateway. It exercises neither a host plugin nor a real user session.
- The hosted hint path (a model call made with a configured key) is not driven: it is a paid call. `gw hint --action set` is refused unless the base URL is loopback, and this skill has no loopback stand-in for the hosted model, so hint decisions that carry a model verdict are unverified here.
- Stats are written by an async recorder. The step polls for up to five seconds. A count that is still short after that means the recorder failed, not that the call was lost.
- `hint_record` takes a skill name, not a handle.

## OpenClaw plugin and local Jev fixture

Run `node --test dist/tests/openclaw-plugin.test.js dist/tests/gateway-preload.test.js dist/tests/gateway-hint.test.js` after the build with loopback sockets available. These tests run the plugin hook against a disposable gateway. They use synthetic decision responses. Check local rendering of hints and menus, silence on invalid results, authorized preload, the 8,000-character limit, same-run reconstruction with one decision and one receipt, and fallback after a gateway downgrade. The hosted provider and a live conversation remain separate checks.

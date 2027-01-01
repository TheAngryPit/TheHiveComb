# TheHiveComb 0.1.0-beta.9.4 · release candidate

## Start with the skills you have

Run `thehivecomb onboard` to see which folders your tools already share. The scan leaves files and permissions alone. Keep this report private because it contains local paths. For dev installs, select the profile or pass an explicit skills directory.

## Give two agents different skills

On a trusted OpenClaw installation, review a registration with `thehivecomb onboard --access --harness-id "$ID"`. Use the [sharing guide](../onboarding.md) to preview and confirm each agent's selection. The first selection closes access for unlisted agents. Update the gateway and plugin together. A shared token relies on the host to identify the agent. Use separate registrations across trust boundaries.

## Fixes and recovery

Both packaged commands include the v1 and v2 benchmark suites. OpenClaw retries with composite tool call IDs count once in Node and Blood. Setup explains which prompt hooks may send text to a provider.

Keep the new gateway while individual rules are active. Older versions do not understand them. Before a downgrade, disconnect the affected clients and revoke their registrations. Reconnect with separate restricted registrations on the previous version. Restoring a shared registration can broaden access. Follow the [upgrade guide](../upgrade.md) and check a fresh session after changing access.

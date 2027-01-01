# Optional pre-roll for Pi Roam 1.12

Use this preview on a trusted single-user machine. Without a local grant the plugin sends nothing. It runs only for the main conversation of each selected session. A session grant covers people who can send messages to that conversation. Do not select a shared session unless everyone involved agrees.

## Enable a session

1. Set up [the local Pi Roam connection](../README.md) and enable pre-roll on the gateway. Confirm that the registration may read the entire selected vault. Keep that vault limited to trusted procedures.
2. Copy this plugin directory to the chosen Pi's own plugins folder as `thehive-comb`. Use the folder reported by `pi-roam paths` for that Pi. Leave existing plugins in place. Enable TheHiveComb and apply the change in Plugins. This plugin uses the host SDK. Do not put credentials in the plugin directory.
3. Get the exact session ID from Pi Roam. From the original package's `integrations/pi` folder, run the following command as the local account that set up the connection. Replace the placeholder. Supply additional IDs only if they should share this registration.

```sh
node roam-grant.mjs '<session-id>'
```

The command creates a private `~/.config/pi/thehivecomb-preload.json` and refuses to replace an existing grant. It pins the connection file by digest. Changing the endpoint or registration requires a new grant.

Ask a natural question that needs a known procedure. Check that the first model request includes the procedure. Repeat in an unlisted session and confirm that no pre-roll occurs there. An explicit MCP lookup can still work independently.

## What leaves the session

The worker checks the session and main conversation against the committed human input. It sends the current plain text to the local gateway. Depending on gateway configuration, Jev can receive this text and candidate descriptions. The model can receive the selected procedure. The worker omits sender metadata, earlier messages and raw session IDs. It skips slash commands, agents, expanded mentions, chat digests and non-text input. Tool rounds receive no additional injection. A retry can request a fresh check. The five-second timeout lets the conversation proceed without pre-roll.

## Stop or change access

Move the grant file out of the config directory to stop new pre-roll requests. To change the list, grant the remaining sessions again. Disable the plugin in Pi Roam to stop the extension. To revoke gateway access as well, use the [connector removal instructions](../README.md). Disabling MCP alone leaves the separate pre-roll permission in place. Revocation cannot recall material already delivered to a model.

The stdio connector remains machine-wide. Granting pre-roll to different sessions does not give them separate vaults or change MCP tool permissions. Use separate trusted installations for separate vault boundaries.

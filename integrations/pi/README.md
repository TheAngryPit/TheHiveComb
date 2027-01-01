# TheHiveComb for Pi and Pi Roam · local preview

Pi CLI connects directly to the local gateway and can preload a procedure before the first reply. Pi Roam starts a local stdio adapter for MCP search and load. For automatic pre-roll, [enable the optional native plugin](roam/README.md) and grant specific sessions access. The plugin uses its own explicit permission and the pinned local gateway registration.

Both clients share the vault without copying skills. Each gets its own registration. Start with a fresh default profile or upgrade a previous Comb-managed connection. The installer leaves unrelated configurations alone.

## Scope

Choose a dedicated trusted vault. This is owner-vault access to the whole selected folder. Use a single-user machine. Pi Roam applies its machine configuration to all agent folders on that machine. Install on the execution host. Do not copy tokens to a phone or another computer. Pi CLI keeps its token in its private mcp.json. Roam rejects headers in that file, so its entry contains only the Node command and the path to the adapter. The adapter reads the token from `~/.config/pi/thehivecomb-connection.json` (mode 0600) on each request. Keep these files out of repositories, logs and shared folders.

## Connect

Use Node 26.15.1 or later, a running matching local gateway and the same gateway directory and port it uses. Replace the sample paths before running. Preview only inspects paths. Choose either or both clients.

```sh
export COMB_BIN=/absolute/path/to/bin/thehivecomb
export COMB_GATEWAY_DIR="$HOME/.theangryskills/gateway"
export COMB_PORT=4791
export COMB_VAULT=/absolute/path/to/trusted-vault
node connect.mjs pi preview
node connect.mjs pi install
pi mcp list
node connect.mjs pi-roam preview
node connect.mjs pi-roam install
```

Pi uses ~/.pi/agent/mcp.json with deferred tools and loads its pre-roll extension from ~/.pi/agent/extensions. The extension sends the current user request to the local gateway when pre-roll is configured there. Depending on the gateway settings, Jev may receive the request and skill descriptions. Pi can mark RPC and extension messages as user input too. Enable this only in a dedicated profile where those sources are trusted. It leaves native slash commands alone and never grants permissions. A Pi --agent-dir override disables this extension until that profile has its own integration. Roam uses ~/.config/pi/mcp.json. Open a new session and ask it to search for a known procedure and read its first instruction. Check the actual search and load results. Model calls may send the contents to the provider.

## Upgrade a Pi Roam connection

If you ran the earlier installer and Roam refused the server, keep the same gateway directory and port. From the new package, run:

```sh
node connect.mjs pi-roam upgrade
```

This migrates the original Comb-managed entry to stdio without another enrollment. It also refreshes the Node path after a Node upgrade. Restart the Roam session and ask it to search for a known skill and read the first instruction. If you have edited the configuration, keep those edits and review the receipt before changing anything.

## Upgrade an existing Pi connection

With the same `COMB_BIN`, `COMB_GATEWAY_DIR` and `COMB_PORT` used to connect Pi, run:

```sh
node connect.mjs pi upgrade
```

This checks the recorded enrollment and installs the extension without replacing the MCP configuration. Repeating the command is safe. It refuses to overwrite an unrelated or modified extension. Open a new Pi session to load it.

To restore the previous MCP-only connection, run `node connect.mjs pi rollback-preload` and start a new session. The gateway enrollment and token stay in place. The command refuses to remove a modified extension. The upgrade does not add pre-roll to Pi Roam.

## Disconnect

Keep the same environment. Each command revokes its own enrollment and removes its unchanged files, including the Pi pre-roll extension when installed. If modified, preserve the configuration and manually revoke the corresponding ID from the receipt via the gateway CLI before removing only the matching server entry.

```sh
node connect.mjs pi remove
node connect.mjs pi-roam remove
```

## Repeat the isolated smoke test

Set COMB_BIN and PI_BIN to the absolute paths of the trusted executables and ROAM_MCP to the absolute path of the bundled @earendil-works/pi-mcp/dist/index.js. In a source checkout, run `node verify.mjs`. It starts a disposable loopback gateway, creates a synthetic vault, checks Pi CLI discovery, exercises search and load with the Roam MCP client on both enrollments, checks overwrite protection, Pi extension upgrade and rollback, and independent revocation, then removes the fixture. Run `node --test preload.test.mjs` for the pre-roll request, session scoping and failure checks. No model or live UI is tested.

## Test the native Roam worker from source

Set `ROAM_SDK` to the absolute path of the installed `@earendil-works/pi-roam` package (tested with 1.12.0). Run `node integrations/pi/verify-roam.mjs` from the repository root. This boots a disposable Pi Roam test server with two sessions and loopback fixtures for the gateway and model. The first request must include the reference, the other session must receive none and the original session must stop receiving it after grant withdrawal. This test makes no live inference calls. Run `node --test integrations/pi/*.test.mjs integrations/pi/roam/*.test.mjs` for the transport, enrollment and input checks.

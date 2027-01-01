# TheHiveComb

This opt-in worker extension is off by default. It requires a local Pi Roam 1.12 installation with an enrolled TheHiveComb MCP server and a gateway with pre-roll configured. It has not yet been validated in a real Pi Roam conversation.

It checks that the current conversation is explicitly enabled, that the agent may call the Comb `load` tool, and that the newest input was authored by a person. It sends just that input to the local gateway. Depending on the gateway's settings, Jev may receive the input and skill descriptions. Chat digests, mention expansions, slash commands, long inputs and uncertain provenance are skipped. A durable per-task marker avoids repeated calls after recovery. No prompt or result is saved in that marker.

A private mode 0600 file `~/.config/pi/thehivecomb-preroll.json` explicitly identifies conversations that may use the existing global `~/.config/pi/mcp.json` enrollment:

```json
{"version":1,"conversations":["CONVERSATION_ID"]}
```

Only add a conversation after verifying that its agent is entitled to that enrollment's vault. Aliased or shadowing MCP servers need particular care: tool-name presence alone does not establish that the agent's server is the same enrollment. The plugin fails closed on malformed or missing configuration. Remove a conversation from the opt-in file or turn off the plugin to stop pre-roll. MCP remains separately configured.

This is a candidate for isolated testing, not an installer or production release. The tests use synthetic requests and a local fake gateway.

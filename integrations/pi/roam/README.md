# TheHiveComb for Pi Roam

Pi Roam supports the Comb MCP connection for skill search and loading. The experimental pre-roll extension remains disabled. Pi Roam can resolve the same tool name to different MCP servers depending on the conversation's location and held configuration. Its pre-request hook does not expose enough information to verify that the effective server is the enrollment the extension would call.

The hook therefore performs no pre-roll requests or context injection, even if enabled. A future integration needs an authoritative way to execute the request through the conversation's effective MCP server or verify that server's enrollment and permissions before sending the request. This experiment is not included in the release package.

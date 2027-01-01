// Pi Roam's hook does not expose the effective MCP server identity. A matching
// tool name alone cannot establish that the configured vault is authorized for
// this conversation. Keep the experimental hook inert until that can be proven.
export async function beforeRequest() {
  return undefined;
}

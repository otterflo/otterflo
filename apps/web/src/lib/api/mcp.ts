/** The API's MCP endpoint (Streamable HTTP). */
export function mcpServerUrl(apiUrl: string): string {
  return `${apiUrl.replace(/\/+$/, "")}/mcp`;
}

/** The command that connects Claude Code to a workspace with one of its API keys. */
export function claudeMcpAddCommand(apiUrl: string, apiKey: string): string {
  return `claude mcp add --transport http otterflo ${mcpServerUrl(apiUrl)} --header "Authorization: Bearer ${apiKey}"`;
}

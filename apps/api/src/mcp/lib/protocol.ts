// What a JSON-RPC body asks of the MCP server, read before the SDK sees it
// (contracts/agents-anywhere.md, "Protocol versions", "Waiting").

/** A single `tools/call` that sent a `progressToken`: its answer streams, so progress can go out while it waits. */
export function streamsProgress(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const message = body as { method?: unknown; params?: { _meta?: { progressToken?: unknown } } };
  const token = message.params?._meta?.progressToken;
  return message.method === 'tools/call' && (typeof token === 'string' || typeof token === 'number');
}

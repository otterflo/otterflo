// What a JSON-RPC body asks of the MCP server, read before the SDK sees it
// (contracts/agents-anywhere.md, "Protocol versions", "Waiting").

/** A single `tools/call` that sent a `progressToken`: its answer streams, so progress can go out while it waits. */
export function streamsProgress(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const message = body as { method?: unknown; params?: { _meta?: { progressToken?: unknown } } };
  const token = message.params?._meta?.progressToken;
  return message.method === 'tools/call' && (typeof token === 'string' || typeof token === 'number');
}

/** The tool a local session calls to run a call its person allowed on a card (src/mcp/lib/mcp-server.ts). */
export const CHECK_APPROVAL_TOOL = 'check_approval';

/**
 * Whether a request lists tools, calls one of `names`, or is a batch (which might do either): the
 * tool sets the server reads only on demand (memory, skill saves, helpers, the web tools) are
 * registered then. A `check_approval` call counts as calling every one of them: it runs the card's
 * call through the tools as they stand, so the card's tool must be there whatever it is.
 */
export function listsOrCalls(body: unknown, names: readonly string[]): boolean {
  if (Array.isArray(body)) return true;
  const message = body && typeof body === 'object' ? (body as { method?: unknown; params?: { name?: unknown } }) : null;
  if (message?.method === 'tools/list') return true;
  if (message?.method !== 'tools/call' || typeof message.params?.name !== 'string') return false;
  return message.params.name === CHECK_APPROVAL_TOOL || names.includes(message.params.name);
}

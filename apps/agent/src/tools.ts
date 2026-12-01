// The run's MCP tools: the servers session/new names (the Otterflo MCP server, through the
// gateway, with the run's token). The server applies the run's rules: Off tools are not listed,
// and a call under Ask waits at the server until the person answers.
import { randomUUID } from 'node:crypto';
import { MCPClient } from '@mastra/mcp';
import { safeText } from './text.js';

/** An MCP server as session/new gives it (ACP's HTTP transport). */
export interface HttpServer {
  type: 'http';
  name: string;
  url: string;
  headers: Array<{ name: string; value: string }>;
}

export interface ToolInfo {
  server: string;
  title?: string;
  readOnly: boolean;
}

/** The toolsets go to Mastra as they are; a tool's type is generic over its schemas. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Toolsets = Record<string, Record<string, any>>;

export interface RunTools {
  toolsets: Toolsets;
  /** By tool name. */
  info: Map<string, ToolInfo>;
  close(): Promise<void>;
}

interface Annotations {
  title?: string;
  readOnlyHint?: boolean;
}

/**
 * Connects to the servers and lists their tools. A tool name two servers share is kept from the
 * first. `timeoutMs` is how long one call may take: longer than the MCP server holds a call for an
 * approval, so the agent hears the answer instead of giving up first.
 */
export async function connectTools(servers: HttpServer[], timeoutMs: number, log: (line: string) => void): Promise<RunTools> {
  if (servers.length === 0) return { toolsets: {}, info: new Map(), close: async () => undefined };
  const client = new MCPClient({
    id: `otterflo-agent-${randomUUID()}`,
    registerProcessHooks: false,
    clientInfo: { name: 'otterflo-agent', version: process.env.OTTERFLO_AGENT_VERSION ?? 'dev' },
    servers: Object.fromEntries(
      servers.map((server) => [
        server.name,
        {
          url: new URL(server.url),
          requestInit: { headers: Object.fromEntries(server.headers.map((header) => [header.name, header.value])) },
          // Otterflo's MCP server speaks the 2025 revision; skip the newer handshake's probe.
          protocolVersion: 'legacy' as const,
          enableServerLogs: false,
          timeout: timeoutMs,
          // A tool error comes back as the result, with its `_meta` (why a held call did not run).
          onToolError: 'return' as const,
        },
      ]),
    ),
  });
  try {
    const { toolsets: listed, errors } = await client.listToolsetsWithErrors();
    const failure = Object.values(errors)[0];
    if (failure) throw new Error(failure);
    const toolsets: Toolsets = {};
    const info = new Map<string, ToolInfo>();
    for (const server of servers) {
      const tools = (listed[server.name] ?? {}) as Record<string, unknown>;
      const kept: Record<string, unknown> = {};
      for (const [name, tool] of Object.entries(tools)) {
        if (info.has(name)) {
          log(`The tool ${safeText(name)} of ${safeText(server.name)} has the name of another server's tool; it is left out.`);
          continue;
        }
        const annotations = (tool as { mcp?: { annotations?: Annotations } }).mcp?.annotations;
        kept[name] = tool;
        info.set(name, { server: server.name, title: (tool as { title?: string }).title ?? annotations?.title, readOnly: annotations?.readOnlyHint === true });
      }
      toolsets[server.name] = kept;
    }
    let closed = false;
    return {
      toolsets,
      info,
      close: async () => {
        if (closed) return;
        closed = true;
        await client.disconnect().catch(() => undefined);
      },
    };
  } catch (error) {
    await client.disconnect().catch(() => undefined);
    throw error;
  }
}

import { randomUUID } from 'node:crypto';
import { MCPClient } from '@mastra/mcp';
import type { Rule } from '../harness.js';

/** The MCP server's name for the run's tools, in step events (`tool.server`). */
export const OTTERFLO_SERVER = 'otterflo';

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/**
 * The rule a tool call follows: the tool's own rule, else the workspace's `*` rule, else the
 * default, where read-only tools (MCP `readOnlyHint`) are allowed and every other tool asks.
 * The annotations come from Otterflo's own MCP server, which the worker trusts.
 */
export function ruleFor(tool: string, rules: Record<string, Rule>, annotations: ToolAnnotations | undefined): Rule {
  return rules[tool] ?? rules['*'] ?? (annotations?.readOnlyHint === true ? 'allowed' : 'ask');
}

export interface ToolInfo {
  title?: string;
  readOnly: boolean;
}

/** The toolset goes to Mastra as is; its tool type is generic over each tool's schemas. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Toolset = Record<string, any>;

export interface RunTools {
  toolset: Toolset;
  info: Map<string, ToolInfo>;
  close(): Promise<void>;
}

/** How long the MCP server may hold a call for an approval when the context doesn't say (MCP_APPROVAL_TIMEOUT_SECONDS). */
export const DEFAULT_APPROVAL_TIMEOUT_SECONDS = 300;

/**
 * How long one MCP tool call may take: longer than the MCP server holds a call for an approval,
 * so the agent hears the server's answer (the person's, or that nobody answered) instead of
 * giving up first.
 */
export function toolTimeoutMs(approvalTimeoutSeconds: number | undefined): number {
  return (approvalTimeoutSeconds ?? DEFAULT_APPROVAL_TIMEOUT_SECONDS) * 1000 + 60_000;
}

/**
 * The workspace's Otterflo tools for one run segment, through the API's MCP server with the run's
 * token. Off tools are left out, so the agent never sees them; Ask tools pause for an approval.
 * The MCP server applies the same rules to the run's calls. `approvalId` is the approval a
 * resumed segment was allowed with: it lets the approved call through the server once, so the
 * person isn't asked twice.
 */
export async function connectTools(
  mcp: { url: string; token: string },
  rules: Record<string, Rule>,
  runId: string,
  approvalId?: string,
  timeoutMs = toolTimeoutMs(undefined),
): Promise<RunTools> {
  const headers: Record<string, string> = { Authorization: `Bearer ${mcp.token}` };
  if (approvalId) headers['X-Otterflo-Approval'] = approvalId;
  const client = new MCPClient({
    id: `run-${runId}-${randomUUID()}`,
    registerProcessHooks: false,
    clientInfo: { name: 'otterflo-agent', version: '0.0.1' },
    servers: {
      [OTTERFLO_SERVER]: {
        url: new URL(mcp.url),
        requestInit: { headers },
        // Otterflo's MCP server speaks the 2025 revision; skip the newer handshake's probe.
        protocolVersion: 'legacy',
        enableServerLogs: false,
        timeout: timeoutMs,
        requireToolApproval: ({ toolName, annotations }) => ruleFor(toolName, rules, annotations) === 'ask',
      },
    },
  });
  try {
    const toolsets = await client.listToolsets();
    const tools = (toolsets[OTTERFLO_SERVER] ?? {}) as Toolset;
    const toolset: Toolset = {};
    const info = new Map<string, ToolInfo>();
    for (const [name, tool] of Object.entries(tools)) {
      const annotations = (tool as { mcp?: { annotations?: ToolAnnotations } }).mcp?.annotations;
      if (ruleFor(name, rules, annotations) === 'off') continue;
      toolset[name] = tool;
      info.set(name, { title: (tool as { title?: string }).title ?? annotations?.title, readOnly: annotations?.readOnlyHint === true });
    }
    return { toolset, info, close: () => client.disconnect().catch(() => undefined) };
  } catch (error) {
    await client.disconnect().catch(() => undefined);
    throw error;
  }
}

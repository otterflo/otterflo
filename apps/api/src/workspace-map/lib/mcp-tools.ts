// The MCP tools `workspace_map` and `describe_folder` (contracts/workspace-map.md, "MCP tools"),
// registered on the Otterflo MCP server by src/mcp/lib/mcp-server.ts before its gate is applied,
// so run tokens' rules cover them like every other tool.
import { Logger } from '@nestjs/common';
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';

const logger = new Logger('McpWorkspaceMapTools');

export interface WorkspaceMapToolInput {
  path?: string;
  depth?: number;
}

export interface DescribeFolderToolInput {
  path: string;
}

/** The tools' work, as the run's person or the key's owner (src/workspace-map/services/workspace-map-tools.ts). */
export interface WorkspaceMapToolset {
  /** The inline map, as Markdown. */
  map(input: WorkspaceMapToolInput): Promise<string>;
  describe(input: DescribeFolderToolInput): Promise<unknown>;
}

async function runTool(open: (() => WorkspaceMapToolset) | undefined, call: (tools: WorkspaceMapToolset) => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    if (!open) throw new ToolError('The workspace map is not available on this server.');
    return await call(open());
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const path = z.string().min(1).max(4096);

export function registerWorkspaceMapTools(server: McpServer, tools: Record<string, RegisteredTool>, open?: () => WorkspaceMapToolset): void {
  tools.workspace_map = server.registerTool(
    'workspace_map',
    {
      title: 'Workspace map',
      description:
        'The layout of the workspace as Markdown: the folders you can open, top levels first, each with what is in it ' +
        '(files by type, size, last change), its note (the first lines of its AGENTS.md or README.md), key files and ' +
        'mounted databases. Deeper folders are summarized; pass a path to look further down.',
      inputSchema: {
        path: path.optional().describe('Folder to map, such as /Marketing. Defaults to "/", every team folder you can open.'),
        depth: z.number().int().min(1).max(10).optional().describe('Levels below the path to show, 1–10. Default: as many as fit.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => runTool(open, async (map) => ({ content: [{ type: 'text', text: await map.map(args) }] })),
  );

  tools.describe_folder = server.registerTool(
    'describe_folder',
    {
      title: 'Describe a folder',
      description:
        'One folder in full, as JSON: its team, files by type, size, last change, its whole note (AGENTS.md or README.md), ' +
        'key files, mounted databases, and its folders one level down.',
      inputSchema: { path: path.describe('The folder, such as /Marketing/Spring launch') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => runTool(open, async (map) => ({ content: [{ type: 'text', text: JSON.stringify(await map.describe(args), null, 2) }] })),
  );
}

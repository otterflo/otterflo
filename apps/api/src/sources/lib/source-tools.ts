// The data source tools of the MCP server (contracts/data-sources.md, "MCP tools"): list_sources,
// describe_source and query_source. They are registered beside the file and task tools
// (src/mcp/lib/mcp-server.ts), so a run's rules gate them like any other. Framework-free.
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';

/** What the tools do, for the asker (the key's owner, or the run's person). */
export interface SourceToolset {
  list(input: { team?: string }): Promise<unknown>;
  describe(input: { source: string; table?: string }): Promise<unknown>;
  query(input: { source: string; sql: string; maxRows?: number }): Promise<unknown>;
}

export const SOURCE_TOOL_NAMES = ['list_sources', 'describe_source', 'query_source'] as const;

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

async function call(open: () => SourceToolset, work: (tools: SourceToolset) => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [json(await work(open()))] };
  } catch (error) {
    // Problems the agent can fix are tool errors, with the REST API's words.
    if (error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const source = z.string().min(1).max(200).describe("The source's id or name, from list_sources");

export function registerSourceTools(server: McpServer, open: () => SourceToolset, tools: Record<string, RegisteredTool>): void {
  tools.list_sources = server.registerTool(
    'list_sources',
    {
      title: 'List data sources',
      description: 'The databases you can query here, with the team folder each is in and the audience you read them as.',
      inputSchema: { team: z.string().min(1).max(100).optional().describe('Only the sources in this team folder (name, key or id).') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => call(open, (t) => t.list(args)),
  );

  tools.describe_source = server.registerTool(
    'describe_source',
    {
      title: 'Describe a data source',
      description:
        'The tables of a data source and their columns, as your audience sees them: hidden columns are left out, masked ones are marked. ' +
        'Name a table for its column types. A masked column can only be selected as it is, in the outer SELECT list.',
      inputSchema: { source, table: z.string().min(1).max(200).optional().describe('One table, for its columns and their types.') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => call(open, (t) => t.describe(args)),
  );

  tools.query_source = server.registerTool(
    'query_source',
    {
      title: 'Query a data source',
      description:
        'Runs one read-only PostgreSQL SELECT on a data source, as your audience, and returns at most maxRows rows (default 100, at most 1,000). ' +
        'Name the columns (no *). Masked columns come back masked and can only be selected as they are: not filtered, joined, grouped, sorted or passed to a function.',
      inputSchema: {
        source,
        sql: z.string().min(1).max(20_000).describe('One SELECT (or WITH … SELECT) statement.'),
        maxRows: z.number().int().min(1).max(1000).optional().describe('At most this many rows, 1–1000. Default 100.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => call(open, (t) => t.query(args)),
  );
}

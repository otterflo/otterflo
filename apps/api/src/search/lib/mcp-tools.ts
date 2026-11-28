// The MCP tools `search` and `grep_files` (contracts/search.md, "MCP tools"), registered on the
// Otterflo MCP server by src/mcp/lib/mcp-server.ts before its gate is applied, so run tokens'
// rules cover them like every other tool.
import { Logger } from '@nestjs/common';
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { MAX_QUERY_CHARS } from './query.js';
import { RESULT_KINDS, type ResultKind } from './scope.js';

const logger = new Logger('McpSearchTools');

export interface SearchToolInput {
  query: string;
  kind?: ResultKind[];
  team?: string;
  limit?: number;
  cursor?: string;
}

export interface GrepToolInput {
  pattern: string;
  path?: string;
  ignoreCase?: boolean;
  maxMatches?: number;
}

/** The tools' work, as the run's person or the key's owner (src/search/services/search-tools.ts). */
export interface SearchToolset {
  search(input: SearchToolInput): Promise<unknown>;
  grep(input: GrepToolInput): Promise<unknown>;
}

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

async function runTool(open: (() => SearchToolset) | undefined, call: (tools: SearchToolset) => Promise<unknown>): Promise<CallToolResult> {
  try {
    if (!open) throw new ToolError('Search is not available on this server.');
    return { content: [json(await call(open()))] };
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

export function registerSearchTools(server: McpServer, tools: Record<string, RegisteredTool>, open?: () => SearchToolset): void {
  tools.search = server.registerTool(
    'search',
    {
      title: 'Search',
      description:
        'Finds files, tasks and chats in the workspace by their words: names, paths, text, task titles, descriptions and ' +
        'comments, chat titles and messages. Each word matches the start of a word; "quoted phrases" match in order. ' +
        'Results are best first, with a snippet. Only what you may open is searched.',
      inputSchema: {
        query: z.string().min(1).max(MAX_QUERY_CHARS).describe('Words to find, such as: launch plan, "spring launch", MKT-12'),
        kind: z.array(z.enum(RESULT_KINDS)).min(1).max(3).optional().describe('Only these kinds. Default: all.'),
        team: z.string().min(1).max(100).optional().describe('Team name or key, such as Marketing or MKT: only its files and tasks, no chats.'),
        limit: z.number().int().min(1).max(50).optional().describe('At most this many results, 1–50. Default 20.'),
        cursor: z.string().min(1).max(300).optional().describe('nextCursor of the results before, for more.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => runTool(open, (search) => search.search(args)),
  );

  tools.grep_files = server.registerTool(
    'grep_files',
    {
      title: 'Grep files',
      description:
        'Searches the text of files under a folder with a regular expression, one line at a time, and returns the ' +
        'matching lines with their paths and line numbers. Rust regex syntax: no backreferences or look-around. ' +
        'Text files up to 1 MiB. A pattern with a literal of 3 or more letters or digits in a row is looked up in an ' +
        'index first, so only the files that may match are read, in any size of workspace; one without (such as .*) ' +
        'reads files one by one and stops at the limits, saying so. `index` says which happened.',
      inputSchema: {
        pattern: z.string().min(1).max(1000).describe('A regular expression, such as budget|forecast or ^## '),
        path: z.string().min(1).max(4096).optional().describe('Folder or file to search. Defaults to "/", every team folder you can read.'),
        ignoreCase: z.boolean().optional().describe('Match regardless of case. Default false.'),
        maxMatches: z.number().int().min(1).max(200).optional().describe('At most this many matching lines, 1–200. Default 50.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => runTool(open, (search) => search.grep(args)),
  );
}

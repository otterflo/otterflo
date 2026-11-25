// design_bind_data and design_unbind (contracts/design.md, "Agents: the design tools", "Live data").
// Registered beside the other design tools (src/mcp/lib/mcp-server.ts), so a run's rules gate them
// like any other: both are in the `design` group. No value ever reaches the model: binding answers
// column names and a row count only. Framework-free.
import { Logger } from '@nestjs/common';
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { DesignOpError } from '@otterflo/design';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { DesignError } from '../../design/lib/design-files.js';
import { ToolError } from '../../mcp/lib/paths.js';

const logger = new Logger('DesignDataTools');

export const DESIGN_DATA_TOOL_NAMES = ['design_bind_data', 'design_unbind'] as const;

export interface BindInput {
  path: string;
  artboard: string;
  oid: string;
  source: string;
  sql: string;
  shape: 'value' | 'bars' | 'line' | 'table';
  fields: { label?: string; value: string };
  format?: { style: 'number' | 'currency' | 'percent'; currency?: string; compact?: boolean; digits?: number };
  refresh?: 'manual' | 'hourly' | 'daily';
  title?: string;
}

export interface UnbindInput {
  path: string;
  artboard: string;
  oid: string;
}

/** What the tools do, for the run's person (or the key's owner) and the agent. */
export interface DesignDataToolset {
  bind(input: BindInput): Promise<unknown>;
  unbind(input: UnbindInput): Promise<unknown>;
}

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

async function call(open: () => DesignDataToolset, work: (tools: DesignDataToolset) => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [json(await work(open()))] };
  } catch (error) {
    if (error instanceof DesignError || error instanceof DesignOpError || error instanceof ToolError || error instanceof AppError) {
      return { isError: true, content: [{ type: 'text', text: error.message }] };
    }
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const path = z.string().min(1).max(4096).describe('The workspace path of the .design folder, such as /Finance/Updates/q4-one-pager.design');
const artboard = z.string().min(1).max(200).describe("The artboard's id (8 characters), or its name when only one artboard has that name");
const oid = z.string().regex(/^[a-z0-9]{6}$/, 'An oid is 6 letters or digits').describe("The element's data-oid (not the artboard's own)");
const column = z.string().min(1).max(63);

export function registerDesignDataTools(server: McpServer, open: () => DesignDataToolset, tools: Record<string, RegisteredTool>): void {
  const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

  tools.design_bind_data = server.registerTool(
    'design_bind_data',
    {
      title: 'Bind live data',
      description:
        "Ties an element to a query on a data source, so it shows live values to each person who views or exports the design, masked as that person's " +
        'audience sees them. The query is checked by running it as you, and you get back its column names and row count only, never its values: ' +
        'screenshots show bound elements as placeholders. Find the source and its columns with list_sources and describe_source first. ' +
        'shape: value (the first row\'s value column, such as a total), bars (label and value per row), line (value over rows, ordered by label) or table. ' +
        'The element is filled with the drawing: bind an empty frame sized for it (a height for bars, line and table).',
      inputSchema: {
        path,
        artboard,
        oid,
        source: z.string().min(1).max(200).describe("The data source's id or name, from list_sources"),
        sql: z.string().min(1).max(20_000).describe('One read-only SELECT (or WITH … SELECT), naming its columns. Masked columns can only be selected as they are.'),
        shape: z.enum(['value', 'bars', 'line', 'table']),
        fields: z
          .object({
            label: column.optional().describe('The column that names each row: bars and line. Not for value.'),
            value: column.describe('The column with the number.'),
          })
          .describe('Column names of the query.'),
        format: z
          .object({
            style: z.enum(['number', 'currency', 'percent']),
            currency: z.string().regex(/^[A-Za-z]{3}$/, 'A three-letter currency code, such as USD').optional(),
            compact: z.boolean().optional().describe('$1.8M rather than $1,840,000.'),
            digits: z.number().int().min(0).max(6).optional().describe('Digits after the point.'),
          })
          .optional(),
        refresh: z.enum(['manual', 'hourly', 'daily']).optional().describe('How often the values are fetched again. Default hourly.'),
        title: z.string().trim().min(1).max(120).optional().describe('A caption drawn above bars, line and table, such as "Q4 revenue by plan".'),
      },
      annotations: writes,
    },
    (args) => call(open, (t) => t.bind(args as BindInput)),
  );

  tools.design_unbind = server.registerTool(
    'design_unbind',
    {
      title: 'Unbind live data',
      description: 'Stops an element showing live data. The binding is removed from the design when no other element uses it.',
      inputSchema: { path, artboard, oid },
      annotations: writes,
    },
    (args) => call(open, (t) => t.unbind(args)),
  );
}

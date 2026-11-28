// The MCP tools `read_document` and `convert_document` (contracts/documents.md), registered on the
// Otterflo MCP server by src/mcp/lib/mcp-server.ts before its gate is applied, so run tokens'
// rules cover them like every other tool.
import { Logger } from '@nestjs/common';
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { OUTPUT_FORMATS, type OutputFormat } from './formats.js';
import type { PageSize } from './print-html.js';

const logger = new Logger('McpDocumentTools');

export interface ReadDocumentInput {
  path: string;
  pages?: string;
  sheet?: string;
  rows?: string;
  offset?: number;
}

export interface ConvertDocumentInput {
  path: string;
  to: OutputFormat;
  outputPath: string;
  pageSize?: PageSize;
}

/** The tools' work, as the run's person or the key's owner (src/documents/services/document-tools.service.ts). */
export interface DocumentToolset {
  read(input: ReadDocumentInput): Promise<{ meta: Record<string, unknown>; text: string }>;
  convert(input: ConvertDocumentInput): Promise<Record<string, unknown>>;
}

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

async function runTool(open: () => DocumentToolset, call: (tools: DocumentToolset) => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await call(open());
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const path = z.string().min(1).max(4096);
const range = z.string().trim().min(1).max(200);

export function registerDocumentTools(server: McpServer, open: () => DocumentToolset, tools: Record<string, RegisteredTool>): void {
  tools.read_document = server.registerTool(
    'read_document',
    {
      title: 'Read a document',
      description:
        'The text of a PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx) or CSV file, as Markdown: headings, lists and tables; ' +
        'PDF pages and slides under "## Page N" and "## Slide N"; spreadsheet cells in tables with column letters and row numbers. ' +
        'Long documents come in parts: the answer says how to read on (pages, sheet and rows, or offset).',
      inputSchema: {
        path: path.describe('Workspace path of the file, for example /Finance/Q4 budget.xlsx'),
        pages: range.optional().describe('PDFs and decks: pages or slides, such as "3", "2-5" or "1,4-6". Default: from the first.'),
        sheet: z.string().trim().min(1).max(200).optional().describe('Spreadsheets: a sheet name or its number from 1. Default: every sheet.'),
        rows: range.optional().describe('Spreadsheets and CSV: rows, such as "1-200" or "501-". Default: from the first.'),
        offset: z.number().int().min(0).max(1_000_000_000).optional().describe('Word files: start this many characters into the text, to read on after a cut answer.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) =>
      runTool(open, async (toolset) => {
        const { meta, text } = await toolset.read(args);
        return { content: [json(meta), ...(text ? [{ type: 'text' as const, text }] : [])] };
      }),
  );

  tools.convert_document = server.registerTool(
    'convert_document',
    {
      title: 'Convert a document',
      description:
        'Saves a Markdown, HTML or text file as a Word (.docx) or PDF file, Markdown slides (separated by --- lines) as a PowerPoint (.pptx), ' +
        'or a CSV or JSON table as an Excel (.xlsx) file. Write the source with write_file first. The output is a new file, or a new version of it.',
      inputSchema: {
        path: path.describe('Workspace path of the source: .md, .html, .txt, .csv or .json'),
        to: z.enum(OUTPUT_FORMATS).describe('docx, pdf, xlsx or pptx'),
        outputPath: path.describe('Where to save, ending in the format, for example /Finance/Investor update.docx'),
        pageSize: z.enum(['letter', 'a4']).optional().describe('PDF only: letter (default) or a4.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => runTool(open, async (toolset) => ({ content: [json(await toolset.convert(args))] })),
  );
}

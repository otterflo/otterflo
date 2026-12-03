// design_screenshot (contracts/design.md, "Agents: the design tools"): a PNG of an artboard or one
// element, as MCP image content. Bound elements are drawn as placeholders, never values, so a
// screenshot never puts live data in front of the model. Framework-free.
import { Logger } from '@nestjs/common';
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { DesignError } from '../../design/lib/design-files.js';
import { ToolError } from '../../mcp/lib/paths.js';

const logger = new Logger('DesignScreenshot');

export const SCREENSHOT_TOOL_NAMES = ['design_screenshot'] as const;

export interface ScreenshotInput {
  path: string;
  artboard: string;
  oid?: string;
  scale?: number;
}

export interface DesignScreenshotToolset {
  /** The PNG, and what it shows. */
  screenshot(input: ScreenshotInput): Promise<{ png: Buffer; meta: Record<string, unknown> }>;
}

export function registerScreenshotTool(server: McpServer, open: () => DesignScreenshotToolset, tools: Record<string, RegisteredTool>): void {
  tools.design_screenshot = server.registerTool(
    'design_screenshot',
    {
      title: 'Screenshot a design',
      description:
        'A PNG of an artboard, or of one element, as people see it: fonts, brand colors and images. Check your work with it after each change. ' +
        'Live data is drawn as placeholders, never values. scale is 0.25 to 2 (default 1); the longest side is at most 2,048 px.',
      inputSchema: {
        path: z.string().min(1).max(4096).describe('The workspace path of the design: a folder holding design.json'),
        artboard: z.string().min(1).max(200).describe("The artboard's id (8 characters), or its name when only one artboard has that name"),
        oid: z.string().regex(/^[a-z0-9]{6}([a-z0-9]{2})?$/, 'An oid is 6 letters or digits').optional().describe('Only this element.'),
        scale: z.number().min(0.25).max(2).optional().describe('0.25 to 2. Default 1.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args): Promise<CallToolResult> => {
      try {
        const { png, meta } = await open().screenshot(args);
        return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }, { type: 'text', text: JSON.stringify(meta, null, 2) }] };
      } catch (error) {
        if (error instanceof DesignError || error instanceof ToolError || error instanceof AppError) {
          return { isError: true, content: [{ type: 'text', text: error.message }] };
        }
        logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
        return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
      }
    },
  );
}

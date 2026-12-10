// The MCP tool generate_image (contracts/model-routing.md, "Images"), listed for every agent the
// API's MCP server serves (the built-in agent, Claude Code, any client) while the workspace can
// use an image model. Its description is the agent's guidance: no agent's prompt needs to know
// it. A run's rules gate it like any tool (rule key `generate_image`). Framework-free.
import { Logger } from '@nestjs/common';
import type { CallToolResult, McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { ASPECT_RATIOS, IMAGE_SIZES } from './image-models.js';
import type { ImageToolset } from './image-toolset.js';
import { MAX_PROMPT_CHARS, MAX_REFERENCES } from './image-toolset.js';

const logger = new Logger('ImageTools');

export const IMAGE_TOOL_NAMES = ['generate_image'] as const;

export const GENERATE_IMAGE_DESCRIPTION =
  'Makes an image (a PNG) from a description, with the best image model this workspace can use, and saves it in the workspace as a new file version: ' +
  'at saveTo, or else in the run\'s folder (in a chat, the chat\'s own files). Use it for pictures and assets: illustrations, product shots, icons, ' +
  'backgrounds, social images, a design\'s hero image. Not for charts, diagrams or text layouts you can build as HTML or a design. ' +
  'Write the prompt as a full description: the subject, composition, style, colors, lighting and mood, and any words to show in quotes. ' +
  'size is 1K, 2K or 4K (by default from the run\'s effort); aspect is the shape, such as 16:9 for a banner or 1:1 for an icon. ' +
  'references are up to 4 workspace images to edit, or to follow in style or subject: say in the prompt what to take from each. ' +
  'designId adds the image to a design (its path, or its id) as an asset, and the answer has its src for the design\'s HTML. ' +
  'Each image costs money (a few cents, more at 4K) and counts against the run\'s and the workspace\'s budgets, so make what was asked, not variations. ' +
  'The answer has the image\'s path, its url (link it when you mention it), its size, the model and the cost, and the image itself when your model sees images: ' +
  'look at it, and make it again with a better prompt if it misses.';

/** A call's problem the agent can act on comes back as a tool error, with its code beside it. */
function toolError(error: unknown, onError: (error: unknown) => void): CallToolResult {
  if (error instanceof ToolError || error instanceof AppError) {
    const code = error.code;
    const details = error instanceof AppError && error.details ? { details: error.details } : {};
    return { isError: true, content: [{ type: 'text', text: error.message }], ...(code ? { _meta: { otterflo: { error: code, ...details } } } : {}) };
  }
  onError(error);
  return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
}

export function registerImageTools(
  server: McpServer,
  open: () => Promise<ImageToolset>,
  tools: Record<string, RegisteredTool>,
  onError: (error: unknown) => void = (error) => logger.error(String(error)),
): void {
  tools.generate_image = server.registerTool(
    'generate_image',
    {
      title: 'Generate an image',
      description: GENERATE_IMAGE_DESCRIPTION,
      inputSchema: {
        prompt: z.string().min(1).max(MAX_PROMPT_CHARS).describe('What the image shows, in full: subject, composition, style, colors, lighting, and any text in quotes.'),
        size: z.enum(IMAGE_SIZES).optional().describe("1K, 2K or 4K. Leave it out for the run's effort's: 1K at Low and Medium, 2K at High and Extra high, 4K at Max and Ultra."),
        aspect: z.enum(ASPECT_RATIOS).optional().describe('Width to height, such as 1:1, 4:3, 3:4, 16:9 or 9:16. Leave it out for a square, or the first reference image\'s shape.'),
        references: z
          .array(z.string().min(1).max(4096))
          .max(MAX_REFERENCES)
          .optional()
          .describe('Up to 4 workspace images (PNG, JPEG or WebP, 5 MiB each) to edit or to follow, such as /Marketing/brand/logo.png.'),
        saveTo: z.string().min(1).max(4096).optional().describe('Where to save it: a workspace path ending in .png. A file already there gets a new version.'),
        designId: z.string().min(1).max(4096).optional().describe("A design to add the image to as an asset: the design's path (a folder holding design.json) or its id."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        return await (await open()).generate(args);
      } catch (error) {
        return toolError(error, onError);
      }
    },
  );
}

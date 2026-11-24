// The MCP tool `post_message` (contracts/agent-runs.md, "Posts and the session"), registered on the
// Otterflo MCP server by src/mcp/lib/mcp-server.ts before its gate is applied, so the run's rules
// cover it like every other tool. Only runs with posts get it: the server registers it when it
// is given a toolset, which the MCP controller does for those runs' tokens alone.
import { Logger } from '@nestjs/common';
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { MAX_POST_ATTACHMENTS, MAX_POST_CHARS, MAX_POSTS, POST_TOOL } from '../../runs/lib/posts.js';

const logger = new Logger('McpPostTools');

export interface PostInput {
  text: string;
  attachments?: string[];
}

export interface PostResult {
  posted: true;
  /** How many times the run has posted, this post included. */
  count: number;
  /** How many more posts it may make. */
  left: number;
}

/** Posting, as the run's person and agent (src/chats/services/chat-posts.service.ts). */
export interface PostToolset {
  post(input: PostInput): Promise<PostResult>;
}

export const POST_DESCRIPTION =
  'Posts to the people you work for: a message in the chat this run belongs to, or a comment on the task it works on. ' +
  'People see only what you post, not your other text or your steps: post your result, a question or a decision for them, ' +
  `in plain words (Markdown). Attach files by their workspace paths. At most ${MAX_POSTS} posts a run.`;

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

export function registerPostTools(server: McpServer, tools: Record<string, RegisteredTool>, open?: () => PostToolset): void {
  if (!open) return;
  tools[POST_TOOL] = server.registerTool(
    POST_TOOL,
    {
      title: 'Post a message',
      description: POST_DESCRIPTION,
      inputSchema: {
        text: z.string().min(1).max(MAX_POST_CHARS).describe('What people read, in Markdown.'),
        attachments: z
          .array(z.string().min(1).max(4096))
          .max(MAX_POST_ATTACHMENTS)
          .optional()
          .describe(`Up to ${MAX_POST_ATTACHMENTS} workspace paths of files or folders to attach, such as /General/plan.md.`),
      },
      // It writes only where the run already works: its own chat, or its own task.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args): Promise<CallToolResult> => {
      try {
        return { content: [json(await open().post(args))] };
      } catch (error) {
        if (error instanceof ToolError || error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
        logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
        return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
      }
    },
  );
}

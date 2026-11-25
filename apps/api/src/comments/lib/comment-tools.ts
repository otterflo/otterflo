// The comment tools of the MCP server (contracts/design.md, "Agents: the design tools"):
// list_comments, add_comment, reply_comment and resolve_comment. They are registered beside the
// other tools (src/mcp/lib/mcp-server.ts), so a run's rules gate them like any other.
// Framework-free.
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { COMMENT_BODY_MAX } from './comment-text.js';

export const COMMENT_TOOL_NAMES = ['list_comments', 'add_comment', 'reply_comment', 'resolve_comment'] as const;

/** What the tools do, for the person the run acts for (or the API key's owner). */
export interface CommentToolset {
  list(input: { path: string; status?: 'open' | 'resolved' | 'all' }): Promise<unknown>;
  add(input: { path: string; text: string; artboard?: string; oid?: string }): Promise<unknown>;
  reply(input: { comment: string; text: string }): Promise<unknown>;
  resolve(input: { comment: string }): Promise<unknown>;
}

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

async function call(open: () => CommentToolset, work: (tools: CommentToolset) => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [json(await work(open()))] };
  } catch (error) {
    // Problems the agent can fix are tool errors, with the REST API's words.
    if (error instanceof AppError || error instanceof ToolError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const path = z.string().min(1).max(4096).describe('Workspace path of the design (a .design folder) or file, such as /Marketing/Spring launch/social-posts.design');
const text = z
  .string()
  .min(1)
  .max(COMMENT_BODY_MAX)
  .describe(`Plain text, at most ${COMMENT_BODY_MAX} characters. Mention a person as <@user:ID> or an agent as <@agent:ID>.`);
const comment = z.string().uuid().describe('A comment id, from list_comments.');

export function registerCommentTools(server: McpServer, open: () => CommentToolset, tools: Record<string, RegisteredTool>): void {
  tools.list_comments = server.registerTool(
    'list_comments',
    {
      title: 'List comments',
      description:
        "The comment threads on a design or file, latest activity first: each thread's first comment (with its pin on an artboard " +
        'or layer, if any) and its replies, and how many threads are open and resolved.',
      inputSchema: { path, status: z.enum(['open', 'resolved', 'all']).optional().describe('Default open.') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => call(open, (t) => t.list(args)),
  );

  tools.add_comment = server.registerTool(
    'add_comment',
    {
      title: 'Add a comment',
      description:
        'Starts a comment thread on a design or file. On a design, pin it to an artboard (its id, from design_get_info) and ' +
        'optionally a layer (its oid). Mentioning an agent in a comment you write starts no run.',
      inputSchema: {
        path,
        text,
        artboard: z.string().min(1).max(200).optional().describe("Designs: the artboard's id, or its name when only one artboard has it."),
        oid: z.string().regex(/^[a-z0-9]{6}$/, 'A layer id is 6 lower-case letters or digits').optional().describe("A layer's oid in that artboard."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => call(open, (t) => t.add(args)),
  );

  tools.reply_comment = server.registerTool(
    'reply_comment',
    {
      title: 'Reply to a comment',
      description: "Replies in a comment's thread, such as what you changed for it.",
      inputSchema: { comment, text },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => call(open, (t) => t.reply(args)),
  );

  tools.resolve_comment = server.registerTool(
    'resolve_comment',
    {
      title: 'Resolve a comment',
      description: "Resolves a comment's thread, once what it asked for is done.",
      inputSchema: { comment },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => call(open, (t) => t.resolve(args)),
  );
}

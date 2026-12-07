// The chat tools of the MCP server (contracts/product-api.md, "Pin, archive and delete", "MCP"):
// list_chats, read_chat, update_chat and delete_chat. Registered beside the other tools
// (src/mcp/lib/mcp-server.ts), so a local session's rules gate them like any other; the MCP server
// offers them to API keys and sign-ins only, never to a run token: a run works in one chat or task,
// and another chat's text copied into a shared chat would reach readers that hidden parts can't
// hide from. Framework-free.
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';

export const CHAT_TOOL_NAMES = ['list_chats', 'read_chat', 'update_chat', 'delete_chat'] as const;

/** The most messages read_chat answers at once, and how many when `limit` is left out. */
export const READ_CHAT_LIMIT = { max: 100, default: 50 } as const;

/** What the tools do, as the person the key or sign-in acts for. */
export interface ChatToolset {
  list(input: { archived?: boolean }): Promise<unknown>;
  read(input: { chatId: string; before?: string; limit?: number }): Promise<unknown>;
  update(input: { chatId: string; pinned?: boolean; archived?: boolean }): Promise<unknown>;
  remove(input: { chatId: string }): Promise<unknown>;
}

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

async function call(open: () => ChatToolset, work: (tools: ChatToolset) => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [json(await work(open()))] };
  } catch (error) {
    // Problems the agent can fix are tool errors, with the REST API's words.
    if (error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const chatId = z.string().uuid().describe('The chat, from list_chats or a chat link.');

export function registerChatTools(server: McpServer, open: () => ChatToolset, tools: Record<string, RegisteredTool>): void {
  tools.list_chats = server.registerTool(
    'list_chats',
    {
      title: 'List chats',
      description:
        "The person's chats: theirs and the ones shared with them, the pinned ones first, then by when they were last active. " +
        'Archived chats are left out; archived: true lists only those. Each has its url, the person\'s access (owner, reply or view), ' +
        'whether they pinned or archived it, and the status of a run at work in it.',
      inputSchema: { archived: z.boolean().optional().describe('true: only the chats the person archived.') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => call(open, (t) => t.list(args)),
  );

  tools.read_chat = server.registerTool(
    'read_chat',
    {
      title: 'Read a chat',
      description:
        "A chat's messages, oldest first, as the person reads them: the newest ones, and with before (a message id) the ones before it. " +
        "An agent's message that used a folder, data source or account the person can't see comes with hidden: true and no content. " +
        'hasMore says whether older messages remain.',
      inputSchema: {
        chatId,
        before: z.string().uuid().optional().describe('A message id: only the messages before it.'),
        limit: z.number().int().min(1).max(READ_CHAT_LIMIT.max).optional().describe(`At most this many messages. Default ${READ_CHAT_LIMIT.default}.`),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => call(open, (t) => t.read(args)),
  );

  tools.update_chat = server.registerTool(
    'update_chat',
    {
      title: 'Pin or archive a chat',
      description:
        "Pins a chat to the top of the person's own chat lists, or archives it out of them; others don't see either. " +
        'Pinning an archived chat brings it back, and archiving unpins it. At most 20 pinned chats.',
      inputSchema: {
        chatId,
        pinned: z.boolean().optional().describe('true pins it; false unpins it.'),
        archived: z.boolean().optional().describe('true archives it; false brings it back.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => call(open, (t) => t.update(args)),
  );

  tools.delete_chat = server.registerTool(
    'delete_chat',
    {
      title: 'Delete a chat',
      description:
        'Deletes a chat for everyone it is shared with: its messages, its members and its files go, and it can\'t be undone. ' +
        "Only its creator, or an owner or admin of the workspace. A run at work in it is stopped first.",
      inputSchema: { chatId },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    (args) => call(open, (t) => t.remove(args)),
  );
}

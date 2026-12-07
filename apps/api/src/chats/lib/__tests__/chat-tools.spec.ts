import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it, vi } from 'vitest';
import { conflict, forbidden } from '../../../common/lib/errors.js';
import { createMcpServer } from '../../../mcp/lib/mcp-server.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { CHAT_TOOLS, ruleForTool } from '../../../tool-rules/lib/tool-catalog.js';
import { CHAT_TOOL_NAMES, type ChatToolset } from '../chat-tools.js';

type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

/** The MCP server as a key's or a sign-in's request builds it, with or without the chat tools (a run token gets none). */
async function connect(chats?: () => ChatToolset) {
  const server = createMcpServer(
    () => Promise.reject(new Error('No storage in this test.')),
    () => ({}) as TaskTools,
    // gate, search, sources, routines, posts, comments, design, design data, screenshots, map, documents, plugins, instructions, GitHub, local
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    chats,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

const toolset = (overrides: Partial<ChatToolset> = {}): ChatToolset => ({
  list: vi.fn(async () => ({ chats: [] })),
  read: vi.fn(async () => ({ messages: [], hasMore: false })),
  update: vi.fn(async () => ({ id: 'c1', pinned: true })),
  remove: vi.fn(async () => ({ deleted: true })),
  ...overrides,
});

// contracts/product-api.md, "Pin, archive and delete", "MCP".
describe('the chat tools on the MCP server', () => {
  it('are listed only when the request may have them, as the catalog names them', async () => {
    const without = await connect();
    const names = (await without.listTools()).tools.map((tool) => tool.name);
    for (const name of CHAT_TOOL_NAMES) expect(names).not.toContain(name);
    await without.close();

    const client = await connect(() => toolset());
    const tools = (await client.listTools()).tools.filter((tool) => (CHAT_TOOL_NAMES as readonly string[]).includes(tool.name));
    expect(tools.map((tool) => ({ tool: tool.name, title: tool.title, readOnly: tool.annotations?.readOnlyHint === true }))).toEqual(
      CHAT_TOOLS.map(({ tool, title, readOnly }) => ({ tool, title, readOnly })),
    );
    expect(tools.find((tool) => tool.name === 'delete_chat')?.annotations?.destructiveHint).toBe(true);
    await client.close();
  });

  it('reads and pins freely, and deleting asks when no rule is set', () => {
    expect(['list_chats', 'read_chat', 'update_chat', 'delete_chat'].map((tool) => ruleForTool(tool, {}, tool.startsWith('list') || tool.startsWith('read')))).toEqual([
      'allowed',
      'allowed',
      'allowed',
      'ask',
    ]);
  });

  it('passes the inputs on and answers JSON', async () => {
    const chats = toolset();
    const client = await connect(() => chats);
    const chatId = '7d6f2c1e-3a4b-4c5d-8e9f-0a1b2c3d4e5f';
    await client.callTool({ name: 'list_chats', arguments: { archived: true } });
    await client.callTool({ name: 'read_chat', arguments: { chatId, limit: 10 } });
    const updated = (await client.callTool({ name: 'update_chat', arguments: { chatId, pinned: true } })) as ToolResult;
    await client.callTool({ name: 'delete_chat', arguments: { chatId } });
    expect(chats.list).toHaveBeenCalledWith({ archived: true });
    expect(chats.read).toHaveBeenCalledWith({ chatId, limit: 10 });
    expect(chats.update).toHaveBeenCalledWith({ chatId, pinned: true });
    expect(chats.remove).toHaveBeenCalledWith({ chatId });
    expect(JSON.parse(updated.content[0]!.text)).toEqual({ id: 'c1', pinned: true });
    await client.close();
  });

  it("answers the API's refusals as tool errors, in its words", async () => {
    const client = await connect(() =>
      toolset({
        update: async () => {
          throw conflict('You can pin up to 20 chats. Unpin one to pin this one.', { details: { limit: 20 } });
        },
        remove: async () => {
          throw forbidden("Only the chat's creator, or an owner or admin, can delete it.");
        },
      }),
    );
    const chatId = '7d6f2c1e-3a4b-4c5d-8e9f-0a1b2c3d4e5f';
    expect(await client.callTool({ name: 'update_chat', arguments: { chatId, pinned: true } })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'You can pin up to 20 chats. Unpin one to pin this one.' }],
    });
    expect(await client.callTool({ name: 'delete_chat', arguments: { chatId } })).toEqual({
      isError: true,
      content: [{ type: 'text', text: "Only the chat's creator, or an owner or admin, can delete it." }],
    });
    // A bad id never reaches the toolset.
    expect(((await client.callTool({ name: 'delete_chat', arguments: { chatId: 'nope' } })) as ToolResult).isError).toBe(true);
    await client.close();
  });
});

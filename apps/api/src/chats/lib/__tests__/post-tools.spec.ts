import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { createMcpServer } from '../../../mcp/lib/mcp-server.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { ToolGate } from '../../../mcp/lib/tool-gate.js';
import { POST_CAP_MESSAGE } from '../../../runs/lib/posts.js';
import { readerFor, RunEventsView } from '../../../sharing/lib/hidden-parts.js';
import { POST_TOOL_LOCATIONS, stepPlaces, UNPLACED } from '../../../sharing/lib/step-places.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { defaultRule, ruleForTool, TOOL_CATALOG, toolsByGroup } from '../../../tool-rules/lib/tool-catalog.js';
import type { PostToolset } from '../post-tools.js';

type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };

/** The MCP server as a run token's request builds it, with or without posting. */
async function connect(posts?: () => PostToolset, gate?: ToolGate) {
  const server = createMcpServer(
    () => Promise.reject(new Error('No storage in this test.')),
    () => ({}) as TaskTools,
    gate,
    undefined,
    undefined,
    undefined,
    posts,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

describe('post_message on the MCP server', () => {
  it('is listed only for a run with posts, with text and attachments', async () => {
    const without = await connect();
    expect((await without.listTools()).tools.map((tool) => tool.name)).not.toContain('post_message');
    await without.close();

    const post = vi.fn(async () => ({ posted: true as const, count: 1, left: 19 }));
    const client = await connect(() => ({ post }));
    const tool = (await client.listTools()).tools.find((item) => item.name === 'post_message')!;
    expect(tool).toBeDefined();
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    // Every argument is placed for the hidden parts: the attachments are where it works, the text isn't.
    expect(Object.keys(tool.inputSchema.properties ?? {}).sort()).toEqual([POST_TOOL_LOCATIONS.paths, ...POST_TOOL_LOCATIONS.other].sort());
    expect(tool.inputSchema.required).toEqual(['text']);

    const result = (await client.callTool({ name: 'post_message', arguments: { text: 'Done.', attachments: ['/General/plan.md'] } })) as ToolResult;
    expect(JSON.parse(result.content[0]!.text)).toEqual({ posted: true, count: 1, left: 19 });
    expect(post).toHaveBeenCalledWith({ text: 'Done.', attachments: ['/General/plan.md'] });
    await client.close();
  });

  it("answers a tool error when it can't post: the cap, or a file the person can't open", async () => {
    const client = await connect(() => ({
      post: async (input) => {
        throw new ToolError(input.attachments?.length ? "You can attach only files and folders the person you work for can open, and /Finance/q4.md isn't one. Nothing was posted." : POST_CAP_MESSAGE);
      },
    }));
    const capped = (await client.callTool({ name: 'post_message', arguments: { text: 'One more.' } })) as ToolResult;
    expect(capped).toEqual({ isError: true, content: [{ type: 'text', text: POST_CAP_MESSAGE }] });
    const attached = (await client.callTool({ name: 'post_message', arguments: { text: 'See this.', attachments: ['/Finance/q4.md'] } })) as ToolResult;
    expect(attached.isError).toBe(true);
    expect(attached.content[0]!.text).toContain("/Finance/q4.md isn't one");
    // Over the limits of its schema: refused before it runs.
    const long = (await client.callTool({ name: 'post_message', arguments: { text: 'x'.repeat(20_001) } })) as ToolResult;
    expect(long.isError).toBe(true);
    await client.close();
  });

  it('follows the run\'s rules: Allowed when nothing is set, and gone when Off', async () => {
    expect(TOOL_CATALOG.find((tool) => tool.tool === 'post_message')).toMatchObject({ source: 'otterflo', readOnly: false, group: 'post' });
    expect(toolsByGroup().find((tool) => tool.tool === 'post_message')).toMatchObject({ group: { id: 'post', title: 'Post to people' }, default: 'allowed' });
    expect(defaultRule('post_message', false)).toBe('allowed');
    expect(ruleForTool('post_message', {}, false)).toBe('allowed');
    expect(ruleForTool('post_message', { '*': 'ask' }, false)).toBe('ask');
    expect(ruleForTool('post_message', { post_message: 'off', '*': 'allowed' }, false)).toBe('off');

    const off: ToolGate = { isOff: (tool) => tool === 'post_message', check: async () => null };
    const client = await connect(() => ({ post: async () => ({ posted: true, count: 1, left: 19 }) }), off);
    expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain('post_message');
    await client.close();
  });

  it('works in the folders of what it attaches, and in none without attachments', () => {
    const otterflo = { name: 'post_message', server: 'otterflo' };
    expect(stepPlaces(otterflo, { text: 'Done.' })).toEqual({ everywhere: false, paths: [], teams: [], taskIds: [] });
    expect(stepPlaces(otterflo, { text: 'See.', attachments: ['/Finance/q4.md', '/General/plan.md'] })).toEqual({
      everywhere: false,
      paths: ['/Finance/q4.md', '/General/plan.md'],
      teams: [],
      taskIds: [],
    });
    // Fails closed: anything it can't pin to a team folder is every folder, unplaced.
    expect(stepPlaces(otterflo, undefined)).toBe(UNPLACED);
    expect(stepPlaces(otterflo, { text: 'x', inputTruncated: true })).toBe(UNPLACED);
    expect(stepPlaces(otterflo, { text: 'x', attachments: ['/'] })).toBe(UNPLACED);
    expect(stepPlaces(otterflo, { text: 'x', attachments: ['/General/../Finance/q4.md'] })).toBe(UNPLACED);
    expect(stepPlaces(otterflo, { text: 'x', attachments: [3] })).toBe(UNPLACED);
    // Another server's post_message is not ours.
    expect(stepPlaces({ name: 'post_message', server: 'slack' }, { text: 'x' })).toBe(UNPLACED);
  });
});

describe('posts in shared chats', () => {
  const teams = [
    { id: 't-general', name: 'General', key: 'GEN', rootId: 'r-general' },
    { id: 't-finance', name: 'Finance', key: 'FIN', rootId: 'r-finance' },
  ];
  const sam = readerFor(teams, { all: false, roots: new Set(['r-general']) });
  const reese = readerFor(teams, { all: false, roots: new Set(['r-general', 'r-finance']) });
  const post = (seq: number, roots: string[], attachments: Array<{ nodeId: string; rootId: string }> = []) => ({
    runId: 'run-1',
    seq,
    type: 'post.created',
    data: { messageId: `m-${seq}`, text: 'Revenue is 12.', attachments, source: 'post', roots },
  });

  it('hides a post from a reader who cannot open a folder it depends on, and never sends its roots', () => {
    const view = new RunEventsView(sam, ['r-general', 'r-finance']);
    expect(view.view(post(1, ['r-general'], [{ nodeId: 'n-plan', rootId: 'r-general' }])).data).toEqual({
      messageId: 'm-1',
      text: 'Revenue is 12.',
      attachments: [{ nodeId: 'n-plan' }],
      source: 'post',
    });
    expect(view.view(post(2, ['r-general', 'r-finance'])).data).toEqual({ messageId: 'm-2', source: 'post', hidden: true, sources: ['Finance'], dataSources: [] });
    // A post written after the run used Finance stays hidden, even when its own roots were lost.
    const after = new RunEventsView(sam, ['r-general', 'r-finance']);
    after.view({ runId: 'run-1', seq: 1, type: 'step.started', data: { stepId: 's1', tool: { name: 'read_file', server: 'otterflo' }, title: 'Read q4.md', roots: ['r-finance'] } });
    expect(after.view(post(2, [])).data).toMatchObject({ hidden: true, sources: ['Finance'] });
  });

  it('shows the post to a reader who can open its folders, with its attachments', () => {
    const view = new RunEventsView(reese, ['r-general', 'r-finance']);
    expect(view.view(post(1, ['r-finance'], [{ nodeId: 'n-q4', rootId: 'r-finance' }])).data).toEqual({
      messageId: 'm-1',
      text: 'Revenue is 12.',
      attachments: [{ nodeId: 'n-q4' }],
      source: 'post',
    });
  });
});

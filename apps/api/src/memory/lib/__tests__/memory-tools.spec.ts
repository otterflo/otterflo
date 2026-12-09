import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer, type RegisteredTool } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { applyGate, type ToolGate } from '../../../mcp/lib/tool-gate.js';
import { MEMORY_TOOL_ARGS, NOWHERE, EVERYWHERE, stepPlaces } from '../../../sharing/lib/step-places.js';
import { ALLOW_BY_DEFAULT, defaultRule, MEMORY_TOOLS } from '../../../tool-rules/lib/tool-catalog.js';
import { type MemoryToolset, registerMemoryTools } from '../memory-tools.js';

type Text = { content: Array<{ text: string }>; isError?: boolean; _meta?: Record<string, unknown> };

async function connected(toolset: MemoryToolset, gate?: ToolGate) {
  const server = new McpServer({ name: 'otterflo', version: '0' }, { capabilities: { tools: {} } });
  const tools: Record<string, RegisteredTool> = {};
  registerMemoryTools(server, () => toolset, tools);
  if (gate) applyGate(tools, gate);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return { client, tools };
}

const calls: Array<[string, unknown]> = [];
const toolset: MemoryToolset = {
  remember: async (input) => {
    calls.push(['remember', input]);
    if (input.text.includes('password')) throw new AppError('memory_refused', "That looks like a password or key, so Otterflo won't remember it.", 400);
    return { status: 'saved', memory: { id: 'm_7q2x9k4d1w', text: input.text } };
  },
  recall: async (input) => {
    calls.push(['recall', input]);
    return { memories: [], history: [], note: 'Link what you use with its url.' };
  },
};

describe('the memory tools', () => {
  it('lists remember and recall as the catalog has them, and no forget tool', async () => {
    const { client, tools } = await connected(toolset);
    const listed = (await client.listTools()).tools.map((tool) => ({ tool: tool.name, title: tool.title, readOnly: tool.annotations?.readOnlyHint === true }));
    expect(listed).toEqual(MEMORY_TOOLS.map(({ tool, title, readOnly }) => ({ tool, title, readOnly })));
    expect(Object.keys(tools)).toEqual(['remember', 'recall']);
    expect(listed.some((tool) => /forget/i.test(tool.tool))).toBe(false);
    await client.close();
  });

  it('keeps their arguments in step with where their steps work', async () => {
    const { client } = await connected(toolset);
    for (const tool of (await client.listTools()).tools) {
      expect(Object.keys(tool.inputSchema.properties ?? {}).sort(), tool.name).toEqual([...MEMORY_TOOL_ARGS[tool.name]!].sort());
    }
    await client.close();
    // recall is a search until what it returned is recorded; remember reads no folder.
    expect(stepPlaces({ name: 'recall', server: 'otterflo' }, { query: 'launch' })).toBe(EVERYWHERE);
    expect(stepPlaces({ name: 'remember', server: 'otterflo' }, { text: 'x', scope: 'team', team: 'Fernway' })).toBe(NOWHERE);
  });

  it('runs both by default: recall only reads, and every save shows with Undo', () => {
    expect(ALLOW_BY_DEFAULT.has('remember')).toBe(true);
    for (const tool of MEMORY_TOOLS) expect(defaultRule(tool.tool, tool.readOnly), tool.tool).toBe('allowed');
  });

  it('passes the input through, refuses bad input by schema, and answers errors with their code', async () => {
    const { client } = await connected(toolset);
    const saved = (await client.callTool({ name: 'remember', arguments: { text: 'Launch day is December 29, 2026.', scope: 'team', team: 'Fernway', kind: 'date' } })) as Text;
    expect(JSON.parse(saved.content[0]!.text)).toMatchObject({ status: 'saved' });
    const refused = (await client.callTool({ name: 'remember', arguments: { text: 'The password is hunter2-x9.', scope: 'personal' } })) as Text;
    expect(refused).toMatchObject({ isError: true, _meta: { otterflo: { error: 'memory_refused' } } });
    // Too long, a bad scope, a bad date: the schema refuses them before the toolset sees them.
    const before = calls.length;
    for (const args of [{ text: 'x'.repeat(281), scope: 'personal' }, { text: 'x', scope: 'everyone' }, { text: 'x', scope: 'personal', since: 'Dec 8' }]) {
      expect(((await client.callTool({ name: 'remember', arguments: args })) as Text).isError).toBe(true);
    }
    expect(((await client.callTool({ name: 'recall', arguments: { query: 'x'.repeat(201) } })) as Text).isError).toBe(true);
    expect(calls.length).toBe(before);
    const recalled = (await client.callTool({ name: 'recall', arguments: { query: 'launch day', past: true, limit: 3 } })) as Text;
    expect(JSON.parse(recalled.content[0]!.text)).toMatchObject({ note: 'Link what you use with its url.' });
    expect(calls.at(-1)).toEqual(['recall', { query: 'launch day', past: true, limit: 3 }]);
    await client.close();
  });

  it('leaves a tool out when its rule is Off', async () => {
    const gate: ToolGate = { isOff: (tool) => tool === 'remember', check: async () => null };
    const { client } = await connected(toolset, gate);
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['recall']);
    await client.close();
  });
});

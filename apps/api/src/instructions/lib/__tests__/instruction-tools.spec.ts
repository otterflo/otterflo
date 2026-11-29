import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { ToolGate } from '../../../mcp/lib/tool-gate.js';
import { INSTRUCTION_TOOLS } from '../../../tool-rules/lib/tool-catalog.js';
import { type InstructionToolset, json, registerInstructionTools } from '../instruction-tools.js';

type Text = { content: Array<{ text: string }>; isError?: boolean };

async function connected(toolset: InstructionToolset, gate?: ToolGate) {
  const server = new McpServer({ name: 'otterflo', version: '0' }, { capabilities: { tools: {} } });
  const tools: Record<string, RegisteredTool> = {};
  registerInstructionTools(server, () => toolset, tools, gate);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return { client, tools };
}

const calls: unknown[] = [];
const toolset: InstructionToolset = {
  get: async (input) => {
    calls.push(['get', input]);
    return { layers: [] };
  },
  update: async (input) => {
    calls.push(['update', input]);
    if (input.scope === 'team') throw new ToolError("Ops isn't a team you can reach.");
    return json({ status: 'done', version: 2 });
  },
};

describe('the instruction tools', () => {
  it('lists both, as the catalog has them, and only get_instructions goes through the gate', async () => {
    const { client, tools } = await connected(toolset);
    const listed = (await client.listTools()).tools.map((tool) => ({ tool: tool.name, title: tool.title, readOnly: tool.annotations?.readOnlyHint === true }));
    expect(listed).toEqual(INSTRUCTION_TOOLS.map(({ tool, title, readOnly }) => ({ tool, title, readOnly })));
    expect(Object.keys(tools)).toEqual(['get_instructions']);
    await client.close();
  });

  it('sends the input through, and answers what the agent can fix as a tool error', async () => {
    const { client } = await connected(toolset);
    expect(JSON.parse(((await client.callTool({ name: 'get_instructions', arguments: { scope: 'workspace' } })) as Text).content[0]!.text)).toEqual({ layers: [] });
    const done = (await client.callTool({ name: 'update_instructions', arguments: { scope: 'personal', content: 'Short answers.', reason: 'Alex likes them.' } })) as Text;
    expect(JSON.parse(done.content[0]!.text)).toEqual({ status: 'done', version: 2 });
    const refused = (await client.callTool({ name: 'update_instructions', arguments: { scope: 'team', team: 'Ops', content: 'x', reason: 'y' } })) as Text;
    expect(refused).toMatchObject({ isError: true, content: [{ text: "Ops isn't a team you can reach." }] });
    // Without a reason, the schema refuses it before the toolset sees it.
    const unexplained = (await client.callTool({ name: 'update_instructions', arguments: { scope: 'personal', content: 'x' } })) as Text;
    expect(unexplained.isError).toBe(true);
    expect(calls.filter((call) => (call as [string])[0] === 'update')).toHaveLength(2);
    await client.close();
  });

  it('leaves update_instructions out when the run’s rule for it is Off', async () => {
    const gate: ToolGate = { isOff: (tool) => tool === 'update_instructions', check: async () => null };
    const { client } = await connected(toolset, gate);
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['get_instructions']);
    await client.close();
  });
});

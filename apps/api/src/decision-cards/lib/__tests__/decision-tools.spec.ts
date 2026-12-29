import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer, type RegisteredTool } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { ToolError } from '../../../mcp/lib/paths.js';
import { DECISION_TOOL_NAMES, type DecisionToolset, registerDecisionTools } from '../decision-tools.js';

async function connected(set: DecisionToolset) {
  const server = new McpServer({ name: 'test', version: '1' }, { capabilities: { tools: {} } });
  const tools: Record<string, RegisteredTool> = {};
  registerDecisionTools(server, () => set, tools);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

describe('the decision tools (contracts/agent-swarms.md, "Asking the person: decision cards")', () => {
  const calls: Array<[string, unknown]> = [];
  const set: DecisionToolset = {
    ask: async (input) => (calls.push(['ask', input]), { card: { id: input.id, status: 'asked' } }),
    askToMerge: async (input) => (calls.push(['merge', input]), { card: { id: `acme/web#${input.number}` } }),
    close: async (input) => {
      calls.push(['close', input]);
      throw new ToolError(`No card "${input.id}" of yours is waiting for an answer.`);
    },
  };

  it('lists ask_person, ask_to_merge and close_card', async () => {
    const client = await connected(set);
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual([...DECISION_TOOL_NAMES]);
    await client.close();
  });

  it('checks a card before it is made: 1 to 5 answers, one-line titles, a place with a path, a full head SHA', async () => {
    calls.length = 0;
    const client = await connected(set);
    const options = (count: number) => Array.from({ length: count }, (_, index) => ({ label: `Answer ${index}` }));
    for (const input of [
      { id: 'a', title: 'Go?', options: [] },
      { id: 'a', title: 'Go?', options: options(6) },
      { id: 'a', title: 'Two\nlines', options: options(2) },
      { id: '', title: 'Go?', options: options(2) },
      { id: 'a', title: 'Go?', options: options(2), about: {} },
      { id: 'a', title: 'Go?', options: options(2), about: { path: ' ' } },
      { id: 'a', title: 'Go?', options: options(2), about: { path: '/General/a.md', quote: '' } },
      { id: 'a', title: 'Go?', options: options(2), about: { path: '/General/a.md', quote: 'x'.repeat(2_001) } },
    ]) {
      expect((await client.callTool({ name: 'ask_person', arguments: input })).isError, JSON.stringify(input)).toBe(true);
    }
    expect((await client.callTool({ name: 'ask_to_merge', arguments: { repo: 'acme/web', number: 12, headSha: '9f2c1ab' } })).isError).toBe(true);
    expect(calls).toEqual([]);
    const asked = await client.callTool({ name: 'ask_person', arguments: { id: 'orbit-post', title: 'Publish the Orbit post?', options: options(2), other: true } });
    expect(asked.isError).toBeFalsy();
    const sha = 'a'.repeat(40);
    expect((await client.callTool({ name: 'ask_to_merge', arguments: { repo: 'acme/web', number: 12, headSha: sha } })).isError).toBeFalsy();
    expect(calls.map(([name]) => name)).toEqual(['ask', 'merge']);
    await client.close();
  });

  it("answers a tool's refusal as a tool error", async () => {
    const client = await connected(set);
    const closed = await client.callTool({ name: 'close_card', arguments: { id: 'orbit-post' } });
    expect(closed).toMatchObject({ isError: true, content: [{ type: 'text', text: 'No card "orbit-post" of yours is waiting for an answer.' }] });
    await client.close();
  });
});

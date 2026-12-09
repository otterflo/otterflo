import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { invalid } from '../../../common/lib/errors.js';
import { createMcpServer } from '../../../mcp/lib/mcp-server.js';
import type { ToolGate } from '../../../mcp/lib/tool-gate.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { ruleForTool, SOURCE_TOOLS } from '../../../tool-rules/lib/tool-catalog.js';
import { SOURCE_TOOL_NAMES, type SourceToolset } from '../source-tools.js';
import { rulesForMode } from '../../../runs/lib/run-modes.js';

const toolset: SourceToolset = {
  list: async () => ({ sources: [{ id: 's1', name: 'Larkspur demo' }] }),
  describe: async ({ source }) => ({ source, tables: [] }),
  query: async ({ sql }) => {
    if (sql.includes('email LIKE')) throw invalid('email is masked for you, so you can only select it as it is.');
    return { rows: [[1]] };
  },
};

async function connected(gate?: ToolGate) {
  const server = createMcpServer(
    () => Promise.reject(new Error('No storage in this test.')),
    () => ({}) as TaskTools,
    gate,
    undefined,
    () => toolset,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

describe('the data source tools on the MCP server', () => {
  it('lists them as the tool catalog has them, all read-only', async () => {
    const client = await connected();
    const tools = (await client.listTools()).tools.filter((tool) => (SOURCE_TOOL_NAMES as readonly string[]).includes(tool.name));
    expect(tools.map((tool) => ({ tool: tool.name, title: tool.title, source: 'otterflo', readOnly: tool.annotations?.readOnlyHint === true }))).toEqual(
      SOURCE_TOOLS.map(({ tool, title, source, readOnly }) => ({ tool, title, source, readOnly })),
    );
    await client.close();
  });

  it('answers with JSON, and with the REST message as a tool error', async () => {
    const client = await connected();
    const listed = (await client.callTool({ name: 'list_sources', arguments: {} })) as { content: Array<{ text: string }> };
    expect(JSON.parse(listed.content[0]!.text)).toEqual({ sources: [{ id: 's1', name: 'Larkspur demo' }] });
    const refused = await client.callTool({ name: 'query_source', arguments: { source: 's1', sql: "SELECT id FROM contacts WHERE email LIKE 'a%'" } });
    expect(refused).toEqual({ isError: true, content: [{ type: 'text', text: 'email is masked for you, so you can only select it as it is.' }] });
    await client.close();
  });

  it("puts a run's rules in front of them: query_source runs unless a rule makes it ask (Ask before changes does)", async () => {
    const asked: string[] = [];
    const rules = rulesForMode('ask_before_changes', {});
    const gate: ToolGate = {
      isOff: () => false,
      check: async (tool, readOnly) => {
        if (ruleForTool(tool, rules, readOnly) === 'allowed') return null;
        asked.push(tool);
        return { isError: true, content: [{ type: 'text', text: `held ${tool}` }] };
      },
    };
    const client = await connected(gate);
    await client.callTool({ name: 'list_sources', arguments: {} });
    await client.callTool({ name: 'describe_source', arguments: { source: 's1' } });
    const held = await client.callTool({ name: 'query_source', arguments: { source: 's1', sql: 'SELECT 1' } });
    expect(held).toEqual({ isError: true, content: [{ type: 'text', text: 'held query_source' }] });
    expect(asked).toEqual(['query_source']);
    // Auto, the default: a query only reads, so it runs.
    expect(ruleForTool('query_source', rulesForMode('auto', {}), true)).toBe('allowed');
    await client.close();
  });
});

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { forbidden } from '../../../common/lib/errors.js';
import { createMcpServer } from '../../../mcp/lib/mcp-server.js';
import type { ToolGate } from '../../../mcp/lib/tool-gate.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { AUTOMATION_TOOLS, ruleForTool } from '../../../tool-rules/lib/tool-catalog.js';
import { AUTOMATION_TOOL_NAMES, AutomationToolError, type AutomationToolset } from '../automation-tools.js';

const toolset: AutomationToolset = {
  list: async () => ({ automations: [{ id: 'a1', name: 'Weekly report' }] }),
  create: async (input) => {
    if (input.name === 'From an automation') throw new AutomationToolError("This run was started by an automation, so it can't create or change automations.");
    return { automation: { name: input.name, triggers: input.triggers } };
  },
  update: async () => {
    throw forbidden('Only Priya Shah, whose automation this is, can change what it does.');
  },
};

async function connected(gate?: ToolGate) {
  const server = createMcpServer(
    () => Promise.reject(new Error('No storage in this test.')),
    () => ({}) as TaskTools,
    gate,
    undefined,
    undefined,
    () => toolset,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

const text = (result: unknown) => (result as { content: Array<{ text: string }> }).content[0]!.text;

describe('the automations tools on the MCP server', () => {
  it('lists them as the tool catalog has them: listing only reads', async () => {
    const client = await connected();
    const tools = (await client.listTools()).tools.filter((tool) => (AUTOMATION_TOOL_NAMES as readonly string[]).includes(tool.name));
    expect(tools.map((tool) => ({ tool: tool.name, title: tool.title, source: 'otterflo', readOnly: tool.annotations?.readOnlyHint === true }))).toEqual(
      AUTOMATION_TOOLS.map(({ tool, title, source, readOnly }) => ({ tool, title, source, readOnly })),
    );
    await client.close();
  });

  it('checks the input, answers with JSON, and refusals are tool errors', async () => {
    const client = await connected();
    expect(JSON.parse(text(await client.callTool({ name: 'list_automations', arguments: {} })))).toEqual({ automations: [{ id: 'a1', name: 'Weekly report' }] });
    const made = await client.callTool({
      name: 'create_automation',
      arguments: { name: 'Weekly report', team: 'Marketing', instruction: 'Summarise.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1' }] },
    });
    expect(JSON.parse(text(made)).automation.triggers).toEqual([{ kind: 'schedule', cron: '0 9 * * 1' }]);
    const badKind = await client.callTool({ name: 'create_automation', arguments: { name: 'X', team: 'M', instruction: 'Y', triggers: [{ kind: 'sometimes' }] } });
    expect(badKind.isError).toBe(true);
    const fromAutomation = await client.callTool({
      name: 'create_automation',
      arguments: { name: 'From an automation', team: 'Marketing', instruction: 'Again.', triggers: [{ kind: 'webhook' }] },
    });
    expect(fromAutomation).toEqual({ isError: true, content: [{ type: 'text', text: "This run was started by an automation, so it can't create or change automations." }] });
    const notOwner = await client.callTool({ name: 'update_automation', arguments: { id: '7f1d1f5e-8f5e-4d7a-9a51-2f0d3c4b5a69', state: 'paused' } });
    expect(notOwner.isError).toBe(true);
    expect(text(notOwner)).toMatch(/Only Priya Shah/);
    await client.close();
  });

  it("puts a run's rules in front of them: making and changing ask, listing doesn't", async () => {
    const asked: string[] = [];
    const gate: ToolGate = {
      isOff: () => false,
      check: async (tool, readOnly) => {
        if (ruleForTool(tool, {}, readOnly) === 'allowed') return null;
        asked.push(tool);
        return { isError: true, content: [{ type: 'text', text: 'Waiting for approval.' }] };
      },
    };
    const client = await connected(gate);
    await client.callTool({ name: 'list_automations', arguments: {} });
    await client.callTool({ name: 'create_automation', arguments: { name: 'X', team: 'Marketing', instruction: 'Y', triggers: [{ kind: 'webhook' }] } });
    await client.callTool({ name: 'update_automation', arguments: { id: '7f1d1f5e-8f5e-4d7a-9a51-2f0d3c4b5a69', state: 'paused' } });
    expect(asked).toEqual(['create_automation', 'update_automation']);
    await client.close();
  });
});

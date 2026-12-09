import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { forbidden } from '../../../common/lib/errors.js';
import { createMcpServer } from '../../../mcp/lib/mcp-server.js';
import type { ToolGate } from '../../../mcp/lib/tool-gate.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { ROUTINE_TOOLS, ruleForTool } from '../../../tool-rules/lib/tool-catalog.js';
import { ROUTINE_TOOL_NAMES, RoutineToolError, type RoutineToolset } from '../routine-tools.js';
import { rulesForMode } from '../../../runs/lib/run-modes.js';

const toolset: RoutineToolset = {
  list: async () => ({ routines: [{ id: 'a1', name: 'Weekly report' }] }),
  create: async (input) => {
    if (input.name === 'From a routine') throw new RoutineToolError("This run was started by a routine, so it can't create or change routines.");
    return { routine: { name: input.name, triggers: input.triggers } };
  },
  update: async () => {
    throw forbidden('Only Alex Morgan, whose routine this is, can change what it does.');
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

describe('the routines tools on the MCP server', () => {
  it('lists them as the tool catalog has them: listing only reads', async () => {
    const client = await connected();
    const tools = (await client.listTools()).tools.filter((tool) => (ROUTINE_TOOL_NAMES as readonly string[]).includes(tool.name));
    expect(tools.map((tool) => ({ tool: tool.name, title: tool.title, source: 'otterflo', readOnly: tool.annotations?.readOnlyHint === true }))).toEqual(
      ROUTINE_TOOLS.map(({ tool, title, source, readOnly }) => ({ tool, title, source, readOnly })),
    );
    await client.close();
  });

  it('checks the input, answers with JSON, and refusals are tool errors', async () => {
    const client = await connected();
    expect(JSON.parse(text(await client.callTool({ name: 'list_routines', arguments: {} })))).toEqual({ routines: [{ id: 'a1', name: 'Weekly report' }] });
    const made = await client.callTool({
      name: 'create_routine',
      arguments: { name: 'Weekly report', team: 'Marketing', instruction: 'Summarize.', triggers: [{ kind: 'schedule', cron: '0 9 * * 1' }] },
    });
    expect(JSON.parse(text(made)).routine.triggers).toEqual([{ kind: 'schedule', cron: '0 9 * * 1' }]);
    const badKind = await client.callTool({ name: 'create_routine', arguments: { name: 'X', team: 'M', instruction: 'Y', triggers: [{ kind: 'sometimes' }] } });
    expect(badKind.isError).toBe(true);
    const fromRoutine = await client.callTool({
      name: 'create_routine',
      arguments: { name: 'From a routine', team: 'Marketing', instruction: 'Again.', triggers: [{ kind: 'webhook' }] },
    });
    expect(fromRoutine).toEqual({ isError: true, content: [{ type: 'text', text: "This run was started by a routine, so it can't create or change routines." }] });
    const notOwner = await client.callTool({ name: 'update_routine', arguments: { id: '7f1d1f5e-8f5e-4d7a-9a51-2f0d3c4b5a69', state: 'paused' } });
    expect(notOwner.isError).toBe(true);
    expect(text(notOwner)).toMatch(/Only Alex Morgan/);
    await client.close();
  });

  it("puts a run's rules in front of them: in Ask before changes making and changing ask, listing doesn't", async () => {
    const asked: string[] = [];
    // Auto, the default, runs all three; the routine's mode is capped at the caller's (RoutineToolsService).
    expect(['list_routines', 'create_routine', 'update_routine'].map((tool) => ruleForTool(tool, {}, tool === 'list_routines'))).toEqual(['allowed', 'allowed', 'allowed']);
    const strict = rulesForMode('ask_before_changes', {});
    const gate: ToolGate = {
      isOff: () => false,
      check: async (tool, readOnly) => {
        if (ruleForTool(tool, strict, readOnly) === 'allowed') return null;
        asked.push(tool);
        return { isError: true, content: [{ type: 'text', text: 'Waiting for approval.' }] };
      },
    };
    const client = await connected(gate);
    await client.callTool({ name: 'list_routines', arguments: {} });
    await client.callTool({ name: 'create_routine', arguments: { name: 'X', team: 'Marketing', instruction: 'Y', triggers: [{ kind: 'webhook' }] } });
    await client.callTool({ name: 'update_routine', arguments: { id: '7f1d1f5e-8f5e-4d7a-9a51-2f0d3c4b5a69', state: 'paused' } });
    expect(asked).toEqual(['create_routine', 'update_routine']);
    await client.close();
  });
});

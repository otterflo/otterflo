import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer, type RegisteredTool } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { AppError, invalid } from '../../../common/lib/errors.js';
import { HELPER_TOOLS } from '../../../tool-rules/lib/tool-catalog.js';
import { helperError } from '../helper-errors.js';
import { HELPER_TOOL_NAMES, helperToolError, type HelperToolset, registerHelperTools } from '../helper-tools.js';

type Calls = Array<[string, unknown]>;

/** A toolset that records its calls and answers them, or throws what `fail` says. */
function toolset(local: boolean, calls: Calls, fail?: unknown): HelperToolset {
  const record = (name: string) => async (input: unknown) => {
    calls.push([name, input]);
    if (fail) throw fail;
    return { ok: name };
  };
  return { local, start: record('start'), list: record('list'), get: record('get'), result: record('result'), wait: record('wait'), message: record('message'), stop: record('stop') };
}

async function connected(set: HelperToolset) {
  const server = new McpServer({ name: 'test', version: '1' }, { capabilities: { tools: {} } });
  const tools: Record<string, RegisteredTool> = {};
  registerHelperTools(server, set, tools);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return { client, tools };
}

const text = (result: unknown) => (result as { content: Array<{ text: string }> }).content[0]!.text;

describe('the helper tools on the MCP server (contracts/agent-swarms.md, "The MCP tools")', () => {
  it('lists the seven tools as the tool catalog of the settings page has them', async () => {
    const { client } = await connected(toolset(false, []));
    const listed = (await client.listTools()).tools.map((tool) => ({ tool: tool.name, title: tool.title, readOnly: tool.annotations?.readOnlyHint === true }));
    expect(listed).toEqual(HELPER_TOOLS.map(({ tool, title, readOnly }) => ({ tool, title, readOnly })));
    expect(listed.map((tool) => tool.tool)).toEqual([...HELPER_TOOL_NAMES]);
    await client.close();
  });

  it("gives a local session swarm and pool, and a run's tools neither", async () => {
    const run = await connected(toolset(false, []));
    const local = await connected(toolset(true, []));
    const props = async (client: Client, name: string) =>
      Object.keys(((await client.listTools()).tools.find((tool) => tool.name === name)!.inputSchema as { properties: Record<string, unknown> }).properties).sort();
    expect(await props(run.client, 'start_helpers')).toEqual(['helpers']);
    expect(await props(local.client, 'start_helpers')).toEqual(['helpers', 'pool', 'swarm']);
    expect(await props(run.client, 'wait_for_helpers')).toEqual(['helpers', 'until']);
    expect(await props(local.client, 'wait_for_helpers')).toEqual(['helpers', 'swarm', 'until']);
    expect(await props(local.client, 'list_helpers')).toEqual(['state', 'swarm']);
    await run.client.close();
    await local.client.close();
  });

  it('checks the input before the toolset hears of it: titles, sizes, task IDs, modes and places', async () => {
    const calls: Calls = [];
    const { client } = await connected(toolset(false, calls));
    const bad = [
      { helpers: [] },
      { helpers: Array.from({ length: 9 }, (_, index) => ({ title: `Part ${index}`, instructions: 'Do it.' })) },
      { helpers: [{ title: 'Two\nlines', instructions: 'Do it.' }] },
      { helpers: [{ title: 'Copy', instructions: '' }] },
      { helpers: [{ title: 'Copy', instructions: 'Do it.', mode: 'yolo' }] },
      { helpers: [{ title: 'Copy', instructions: 'Do it.', where: 'mars' }] },
      { helpers: [{ title: 'Copy', instructions: 'Do it.', scope: { write: Array.from({ length: 21 }, (_, index) => `/Engineering/${index}`) } }] },
      { helpers: [{ retry: 'not a task' }] },
    ];
    for (const input of bad) expect((await client.callTool({ name: 'start_helpers', arguments: input })).isError, JSON.stringify(input)).toBe(true);
    expect((await client.callTool({ name: 'get_helper', arguments: { helper: 'DEV13' } })).isError).toBe(true);
    expect((await client.callTool({ name: 'message_helper', arguments: { helper: 'DEV-13', text: 'x'.repeat(8_001) } })).isError).toBe(true);
    expect(calls).toEqual([]);
    // A new helper and a retry in one call: both shapes go through.
    const ok = await client.callTool({
      name: 'start_helpers',
      arguments: { helpers: [{ title: 'Pricing table', instructions: 'Build it.', scope: { write: ['/Engineering/web/pricing'] }, combine: 'lead_branch' }, { retry: 'DEV-13', instructions: 'Try again.' }] },
    });
    expect(ok.isError).toBeFalsy();
    expect(calls).toEqual([
      ['start', { helpers: [{ title: 'Pricing table', instructions: 'Build it.', scope: { write: ['/Engineering/web/pricing'] }, combine: 'lead_branch' }, { retry: 'DEV-13', instructions: 'Try again.' }] }],
    ]);
    await client.close();
  });

  it("answers the contract's errors with their code beside the text, and others plainly", async () => {
    const scoped = await connected(toolset(false, [], helperError('scope_overlap', "/Engineering/copy is DEV-14's until it ends.")));
    const result = await scoped.client.callTool({ name: 'start_helpers', arguments: { helpers: [{ title: 'Copy', instructions: 'Write it.' }] } });
    expect(result).toMatchObject({ isError: true, _meta: { otterflo: { error: 'scope_overlap' } } });
    expect(text(result)).toBe("/Engineering/copy is DEV-14's until it ends.");
    const plain = await connected(toolset(false, [], invalid('text must be 1 to 8000 characters.')));
    const answer = await plain.client.callTool({ name: 'stop_helper', arguments: { helper: 'DEV-13' } });
    expect(answer.isError).toBe(true);
    expect(answer._meta).toBeUndefined();
    const broken = await connected(toolset(false, [], new Error('boom')));
    expect(text(await broken.client.callTool({ name: 'list_helpers', arguments: {} }))).toBe('Something went wrong. Try again.');
    await Promise.all([scoped.client.close(), plain.client.close(), broken.client.close()]);
  });

  it('passes spend and place codes through as the start checks gave them', () => {
    expect(helperToolError(new AppError('budget_spent', "Marketing's budget for November is spent.", 403))).toMatchObject({ _meta: { otterflo: { error: 'budget_spent' } } });
    expect(helperToolError(new Error('x'))).toBeNull();
  });
});

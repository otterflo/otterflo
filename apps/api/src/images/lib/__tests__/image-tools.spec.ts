import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import { GENERATE_IMAGE_DESCRIPTION, registerImageTools } from '../image-tools.js';
import type { ImageToolset } from '../image-toolset.js';

/** generate_image on a server of its own, on a toolset that answers `generate` as given. */
async function connected(generate: ImageToolset['generate'], onError?: (error: unknown) => void) {
  const server = new McpServer({ name: 'otterflo', version: '1' }, { capabilities: { tools: {} } });
  registerImageTools(server, async () => ({ generate }), {}, onError);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

describe('generate_image on the MCP server (contracts/model-routing.md, "Images")', () => {
  it('is listed with its guidance and its arguments, writing and reaching outside', async () => {
    const client = await connected(async () => ({ content: [] }));
    const { tools } = await client.listTools();
    await client.close();
    expect(tools).toHaveLength(1);
    const tool = tools[0]!;
    expect(tool.name).toBe('generate_image');
    expect(tool.description).toBe(GENERATE_IMAGE_DESCRIPTION);
    expect(tool.inputSchema.required).toEqual(['prompt']);
    expect((tool.inputSchema.properties as Record<string, { enum?: string[] }>).size?.enum).toEqual(['1K', '2K', '4K']);
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: true });
    // The guidance any agent reads, with no prompt of its own: what it is for, what it costs, what comes back.
    expect(GENERATE_IMAGE_DESCRIPTION).toContain('costs money');
    expect(GENERATE_IMAGE_DESCRIPTION).toContain('Not for charts, diagrams or text layouts');
  });

  it('answers what the toolset made, and a problem as a tool error with its code', async () => {
    const made = await connected(async (input) => ({ content: [{ type: 'text', text: JSON.stringify({ path: '/General/x.png', prompt: input.prompt }) }] }));
    const answer = await made.callTool({ name: 'generate_image', arguments: { prompt: 'An otter' } });
    expect(answer.isError).toBeFalsy();
    expect(JSON.parse((answer.content as Array<{ text: string }>)[0]!.text)).toEqual({ path: '/General/x.png', prompt: 'An otter' });
    await made.close();

    const blocked = await connected(async () => {
      throw new ToolError('Google declined to make this image.');
    });
    expect(await blocked.callTool({ name: 'generate_image', arguments: { prompt: 'x' } })).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Google declined to make this image.' }] });
    await blocked.close();

    const spent = await connected(async () => {
      throw new AppError('budget_spent', "Marketing's budget for December is spent. No image was made.", 403, { budget: { id: 'b1' } });
    });
    expect(await spent.callTool({ name: 'generate_image', arguments: { prompt: 'x' } })).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: "Marketing's budget for December is spent. No image was made." }],
      _meta: { otterflo: { error: 'budget_spent', details: { budget: { id: 'b1' } } } },
    });
    await spent.close();

    const logged: unknown[] = [];
    const broken = await connected(
      async () => {
        throw new Error('database is down');
      },
      (error) => logged.push(error),
    );
    expect(await broken.callTool({ name: 'generate_image', arguments: { prompt: 'x' } })).toMatchObject({ isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] });
    expect(logged).toHaveLength(1);
    await broken.close();
  });

  it('refuses a size or a shape it does not take, before the toolset runs', async () => {
    let ran = 0;
    const client = await connected(async () => {
      ran++;
      return { content: [] };
    });
    expect((await client.callTool({ name: 'generate_image', arguments: { prompt: 'x', size: '8K' } })).isError).toBe(true);
    expect((await client.callTool({ name: 'generate_image', arguments: { prompt: 'x', aspect: '16:10' } })).isError).toBe(true);
    expect((await client.callTool({ name: 'generate_image', arguments: { prompt: 'x', references: ['/a.png', '/b.png', '/c.png', '/d.png', '/e.png'] } })).isError).toBe(true);
    await client.close();
    expect(ran).toBe(0);
  });
});

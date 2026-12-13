import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { parseArtboard } from '@otterflo/design';
import { describe, expect, it } from 'vitest';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import { createMcpServer } from '../../../mcp/lib/mcp-server.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { DESIGN_TOOLS, ruleForTool } from '../../../tool-rules/lib/tool-catalog.js';
import type { DesignEvent } from '../design-events.js';
import { DesignError, type DesignFiles } from '../design-files.js';
import { DESIGN_TOOL_NAMES } from '../design-tools.js';
import { checkImageBytes, cssValue, type DesignToolContext, DesignToolset, layerOutline, splitRoot } from '../design-toolset.js';

const published: DesignEvent[] = [];
const design = { node: { id: 'n1', path: '/Marketing/a.design' }, path: '/Marketing/a.design', name: 'a.design' };

/** A context whose files resolve one design and fail on anything else. */
const context = (): DesignToolContext => ({
  files: {
    resolve: async () => design,
    list: async () => {
      throw new DesignError(404, 'No artboard "Story" in a.design. design_get_info lists its artboards.');
    },
  } as unknown as DesignFiles,
  workspaceId: 'w1',
  agent: { id: 'claude-code', name: 'Claude Code' },
  person: { id: 'u1', name: 'Alex Morgan' },
  runId: null,
  writeScope: null,
  publish: async (_node, event) => {
    published.push(event);
  },
});

async function connected() {
  const server = createMcpServer(
    () => Promise.reject(new Error('No storage in this test.')),
    () => ({}) as TaskTools,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    async () => context(),
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

describe('the design tools on the MCP server', () => {
  it('lists them as the tool catalog has them; the read tools only read', async () => {
    const client = await connected();
    const tools = (await client.listTools()).tools.filter((tool) => (DESIGN_TOOL_NAMES as readonly string[]).includes(tool.name));
    expect(tools.map((tool) => ({ tool: tool.name, title: tool.title, readOnly: tool.annotations?.readOnlyHint === true })).sort((a, b) => a.tool.localeCompare(b.tool))).toEqual(
      DESIGN_TOOLS.filter((t) => (DESIGN_TOOL_NAMES as readonly string[]).includes(t.tool))
        .map(({ tool, title, readOnly }) => ({ tool, title, readOnly }))
        .sort((a, b) => a.tool.localeCompare(b.tool)),
    );
    // The write tools run by default; a workspace can still make them ask.
    expect(DESIGN_TOOL_NAMES.every((name) => DESIGN_TOOLS.some((t) => t.tool === name))).toBe(true);
    for (const tool of DESIGN_TOOLS.filter((t) => !t.readOnly)) expect(ruleForTool(tool.tool, {}, false), tool.tool).toBe('allowed');
    await client.close();
  });

  it('answers a problem as a tool error and tells the activity stream it failed', async () => {
    published.length = 0;
    const client = await connected();
    const result = await client.callTool({ name: 'design_set_text', arguments: { path: '/Marketing/a.design', artboard: 'Story', oid: 'abc123', text: 'Hi' } });
    expect(result).toEqual({ isError: true, content: [{ type: 'text', text: 'No artboard "Story" in a.design. design_get_info lists its artboards.' }] });
    expect(published.map((e) => [e.type, (e as { status?: string }).status, (e as { tool?: string }).tool])).toEqual([
      ['design.activity', 'started', 'design_set_text'],
      ['design.activity', 'failed', 'design_set_text'],
    ]);
    expect(published[0]).toMatchObject({ designNodeId: 'n1', oids: ['abc123'], agent: { id: 'claude-code', name: 'Claude Code' }, person: { id: 'u1', name: 'Alex Morgan' }, runId: null });
    await client.close();
  });
});

describe('design tool helpers', () => {
  it('read numbers as px, except where CSS takes them bare', () => {
    expect(cssValue('fontSize', 64)).toBe('64px');
    expect(cssValue('opacity', 0.5)).toBe('0.5');
    expect(cssValue('lineHeight', 1.2)).toBe('1.2');
    expect(cssValue('color', 'var(--brand-primary)')).toBe('var(--brand-primary)');
    expect(cssValue('color', null)).toBeNull();
  });

  it('outline layers one line each', () => {
    const tree = parseArtboard(
      '<div data-artboard data-oid="k3f9x2ab" data-name="Post"><div data-oid="hdr001" data-name="Header"><p data-oid="txt001">Hello <b>you</b></p></div><img data-oid="img001" data-bind="rv7k2m"></div>',
    );
    expect(layerOutline(tree.root, 10).join('\n')).toBe(
      ['k3f9x2ab artboard "Post"', '  hdr001 frame "Header"', '    txt001 text "Hello you"', '  img001 image "Image" bind=rv7k2m'].join('\n'),
    );
    expect(layerOutline(tree.root, 0)).toEqual(['k3f9x2ab artboard "Post" (+2 inside)']);
  });

  it('take images whose bytes match their name', () => {
    expect(() => checkImageBytes('a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).not.toThrow();
    expect(() => checkImageBytes('a.svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).not.toThrow();
    expect(() => checkImageBytes('a.png', Buffer.from('<html>'))).toThrow(DesignError);
    expect(() => checkImageBytes('a.txt', Buffer.from('x'))).toThrow(DesignError);
  });

  it("tell the artboard's own id from its elements'", () => {
    expect(splitRoot(['k3f9x2ab', 'abc123', 'abc123'], 'k3f9x2ab')).toEqual({ root: true, elements: ['abc123'] });
  });
});

describe("the design tools give the design its page in the app (url)", () => {
  const WEB = 'https://app.acme.example';
  const links = workspaceLinks(WEB, 'acme');
  const node = { id: '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b', name: 'Social posts', path: '/Marketing/Social posts' };
  const social = { node, path: node.path, name: node.name };
  /** A design with no artboards and no brand kit, read and made through fakes. */
  const toolset = (withLinks: boolean) =>
    new DesignToolset({
      ...context(),
      files: {
        resolve: async () => social,
        list: async () => ({ design: social, assets: new Map() }),
        readManifest: async () => ({ manifest: { bindings: {}, template: 'blank' }, node: null, version: null }),
        readArtboards: async () => [],
        readKit: async () => ({ kit: null, folder: '/General/Company/brand', problem: 'No brand kit yet.', voice: null }),
        createDesign: async () => ({ design: social, kind: 'ui', manifestNode: { id: 'm1' }, artboards: [], kit: { kit: null, folder: '/General/Company/brand', problem: 'No brand kit yet.' }, files: [] }),
      } as unknown as DesignFiles,
      ...(withLinks ? { links: async () => links } : {}),
    });

  it('design_get_info and design_create answer with url', async () => {
    const url = `${WEB}/w/acme/files/social-posts-4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b`;
    const info = await toolset(true).getInfo({ path: node.path });
    expect(info.result).toMatchObject({ path: node.path, url, template: 'blank', artboards: [] });
    const made = await toolset(true).create({ path: node.path });
    expect(made.result).toMatchObject({ path: node.path, url });
  });

  it('answers without url when the server has no links', async () => {
    expect((await toolset(false).getInfo({ path: node.path })).result).not.toHaveProperty('url');
  });
});

describe('CAD models and circuit boards (contracts/design.md, "Kinds")', () => {
  const node = { id: '7a1d2c3b-4a59-4687-9a0b-1c2d3e4f5a6b', name: 'Bracket', path: '/Marketing/Bracket' };
  const bracket = { node, path: node.path, name: node.name };
  const made: unknown[] = [];
  const toolset = (manifest: Record<string, unknown>) =>
    new DesignToolset({
      ...context(),
      files: {
        resolve: async () => bracket,
        list: async () => ({ design: bracket, assets: new Map() }),
        readManifest: async () => ({ manifest: { format: 1, order: [], bindings: {}, ...manifest }, node: null, version: null }),
        storage: { list: async () => ({ nodes: [{ id: 'f1', parentId: node.id, kind: 'file', name: 'model.js' }, { id: 'f2', parentId: node.id, kind: 'folder', name: 'exports' }] }) },
        createDesign: async (input: unknown) => {
          made.push(input);
          return { design: bracket, kind: 'cad', manifestNode: { id: 'm1' }, artboards: [], kit: null, files: [{ name: 'model.js', node: { id: 'f1' } }, { name: 'params.json', node: { id: 'f2' } }] };
        },
      } as unknown as DesignFiles,
    });

  it('design_create makes one with kind, answering its files and what to do next', async () => {
    const result = await toolset({ kind: 'cad' }).create({ path: node.path, kind: 'cad' });
    expect(made.at(-1)).toMatchObject({ folder: '/Marketing', name: 'Bracket', kind: 'cad', template: null });
    expect(result.changed).toEqual([node.id, 'm1', 'f1', 'f2']);
    expect(result.result).toMatchObject({ path: node.path, kind: 'cad', files: ['design.json', 'model.js', 'params.json'] });
    expect(result.result.next).toContain('otterflo-cad build "/Marketing/Bracket" --render iso');
  });

  it('design_get_info says what it is and its files; the artboard tools say what to do instead', async () => {
    const info = await toolset({ kind: 'cad', units: 'mm' }).getInfo({ path: node.path });
    expect(info.result).toEqual({ path: node.path, kind: 'cad', files: ['model.js', 'exports/'], next: expect.stringContaining('otterflo-cad build') });
    const pcb = toolset({ kind: 'pcb' });
    await expect(pcb.getLayers({ path: node.path, artboard: 'x' })).rejects.toThrow(/is a circuit board, not an HTML design: .*otterflo-pcb build "\/Marketing\/Bracket" --route --render board/);
    await expect(toolset({ kind: 'sheet-metal' }).getHtml({ path: node.path, artboard: 'x' })).rejects.toThrow(/doesn't know \("sheet-metal"\)/);
    const later = await toolset({ kind: 'sheet-metal' }).getInfo({ path: node.path });
    expect(later.result).toMatchObject({ kind: 'sheet-metal', next: expect.stringContaining('write_file') });
  });
});

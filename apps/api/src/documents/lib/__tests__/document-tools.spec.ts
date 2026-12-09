import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { approvalDetails, approvalTitle } from '../../../mcp/lib/approval-text.js';
import { createMcpServer } from '../../../mcp/lib/mcp-server.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { ToolGate } from '../../../mcp/lib/tool-gate.js';
import { EDIT_TOOLS, rulesForMode } from '../../../runs/lib/run-modes.js';
import { DOCUMENT_TOOL_LOCATIONS, stepPlaces } from '../../../sharing/lib/step-places.js';
import type { TaskTools } from '../../../tasks/services/task-tools.js';
import { DOCUMENT_TOOLS, ruleForTool } from '../../../tool-rules/lib/tool-catalog.js';
import type { DocumentToolset } from '../document-tools.js';

const toolset: DocumentToolset = {
  read: async (input) => {
    if (input.path.endsWith('.md')) throw new ToolError('read_document reads .pdf, .docx, .xlsx, .pptx and .csv files. Use read_file for text files.');
    return { meta: { path: input.path, format: 'pdf', pages: 1 }, text: '## Page 1\n\nHello' };
  },
  convert: async (input) => ({ path: input.outputPath, version: 1, from: input.path, format: input.to }),
};

async function connected(gate?: ToolGate) {
  const server = createMcpServer(
    () => Promise.reject(new Error('No storage in this test.')),
    () => ({}) as TaskTools,
    gate,
    // search, sources, routines, posts, comments, design tools, design data, screenshots, workspace map
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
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

describe('read_document and convert_document on the MCP server', () => {
  it('lists both, as the tool catalog says, with every argument placed for chat sharing', async () => {
    const client = await connected();
    const listed = (await client.listTools()).tools.filter((tool) => tool.name in DOCUMENT_TOOL_LOCATIONS);
    expect(listed.map((tool) => ({ tool: tool.name, title: tool.title, readOnly: tool.annotations?.readOnlyHint === true }))).toEqual(
      DOCUMENT_TOOLS.map(({ tool, title, readOnly }) => ({ tool, title, readOnly })),
    );
    for (const tool of listed) {
      const places = DOCUMENT_TOOL_LOCATIONS[tool.name]!;
      expect(Object.keys(tool.inputSchema.properties ?? {}).sort(), tool.name).toEqual([places.path, ...places.alsoPaths, ...places.other].sort());
    }
    expect(listed.find((tool) => tool.name === 'convert_document')!.inputSchema.required).toEqual(['path', 'to', 'outputPath']);
    await client.close();
  });

  it('answers the details as JSON and the text after them, and problems as tool errors', async () => {
    const client = await connected();
    expect(await client.callTool({ name: 'read_document', arguments: { path: '/General/a.pdf' } })).toEqual({
      content: [
        { type: 'text', text: JSON.stringify({ path: '/General/a.pdf', format: 'pdf', pages: 1 }, null, 2) },
        { type: 'text', text: '## Page 1\n\nHello' },
      ],
    });
    expect(await client.callTool({ name: 'read_document', arguments: { path: '/General/a.md' } })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('Use read_file') }] });
    const converted = await client.callTool({ name: 'convert_document', arguments: { path: '/General/a.md', to: 'docx', outputPath: '/General/a.docx' } });
    expect(JSON.parse((converted.content as Array<{ text: string }>)[0]!.text)).toEqual({ path: '/General/a.docx', version: 1, from: '/General/a.md', format: 'docx' });
    expect(await client.callTool({ name: 'convert_document', arguments: { path: '/General/a.md', to: 'odt', outputPath: '/General/a.odt' } })).toMatchObject({ isError: true });
    await client.close();
  });

  it('puts the run gate in front of both', async () => {
    const asked: Array<[string, boolean]> = [];
    const client = await connected({
      isOff: (tool) => tool === 'read_document',
      check: async (tool, readOnly) => {
        asked.push([tool, readOnly]);
        return { isError: true, content: [{ type: 'text', text: `held ${tool}` }] };
      },
    });
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).not.toContain('read_document');
    expect(await client.callTool({ name: 'convert_document', arguments: { path: '/General/a.md', to: 'pdf', outputPath: '/General/a.pdf' } })).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'held convert_document' }],
    });
    expect(asked).toEqual([['convert_document', false]]);
    await client.close();
  });
});

describe('the rules for the document tools', () => {
  it('reads and converts without asking, like write_file; Ask before changes asks, and Accept edits lets it run', () => {
    expect(ruleForTool('read_document', {}, true)).toBe('allowed');
    expect(ruleForTool('convert_document', {}, false)).toBe('allowed');
    expect(rulesForMode('ask_before_changes', {}).convert_document).toBe('ask');
    expect(EDIT_TOOLS).toContain('convert_document');
    expect(rulesForMode('accept_edits', { convert_document: 'ask' }).convert_document).toBe('allowed');
    expect(rulesForMode('accept_edits', { convert_document: 'off' }).convert_document).toBe('off');
  });

  it('places a step in the folders of the files it reads and writes', () => {
    const otterflo = (name: string) => ({ name, server: 'otterflo' });
    expect(stepPlaces(otterflo('read_document'), { path: '/Finance/Q4.xlsx', sheet: 'Summary' })).toEqual({ everywhere: false, paths: ['/Finance/Q4.xlsx'], teams: [], taskIds: [] });
    expect(stepPlaces(otterflo('convert_document'), { path: '/General/update.md', to: 'pdf', outputPath: '/Finance/update.pdf' })).toEqual({
      everywhere: false,
      paths: ['/General/update.md', '/Finance/update.pdf'],
      teams: [],
      taskIds: [],
    });
    expect(stepPlaces(otterflo('convert_document'), { path: '/General/update.md', to: 'pdf', outputPath: '../update.pdf' })).toEqual({ everywhere: true, unplaced: true });
    expect(stepPlaces(otterflo('read_document'), { path: '/General/a.pdf', inputTruncated: true })).toEqual({ everywhere: true, unplaced: true });
  });

  it("words the approval card with the file it saves", () => {
    const args = { path: '/Finance/update.md', to: 'docx', outputPath: '/Finance/Investor update.docx' };
    expect(approvalTitle('convert_document', args)).toBe('Save Investor update.docx');
    expect(approvalDetails('OpenCode', 'convert_document', args)).toBe('OpenCode wants to save /Finance/Investor update.docx, made from /Finance/update.md.');
    expect(approvalTitle('read_document', { path: '/Finance/Q4.xlsx' })).toBe('Read Q4.xlsx');
  });
});

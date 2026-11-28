import { afterAll, describe, expect, it } from 'vitest';
import type { DesignRendererClient } from '../../../design-export/services/design-renderer.client.js';
import { ToolError } from '../../../mcp/lib/paths.js';
import type { WorkspaceFiles, WriteFileInput } from '../../../mcp/lib/workspace-files.js';
import { docxFile, minimalPdf, p } from '../../lib/__tests__/fixtures.js';
import { MEDIA_TYPES } from '../../lib/formats.js';
import { DocumentToolsService } from '../document-tools.service.js';
import { DocumentWorkers } from '../document-workers.service.js';

/** Files by path, as WorkspaceFiles serves them to the document tools. */
function fakeFiles(files: Record<string, Uint8Array | string>) {
  const writes: WriteFileInput[] = [];
  const reads: Array<{ path: string; maxBytes: number }> = [];
  const workspace = {
    async readBytes(input: { path: string; maxBytes: number }) {
      reads.push(input);
      const content = files[input.path];
      if (content === undefined) throw new ToolError(`No file at ${input.path}.`);
      const bytes = Buffer.from(typeof content === 'string' ? new TextEncoder().encode(content) : content);
      return { meta: { path: input.path, version: 3, latestVersion: 3, size: bytes.length, mediaType: null, updatedAt: '', updatedBy: 'Alex Morgan' }, bytes };
    },
    async writeFile(input: WriteFileInput) {
      writes.push(input);
      return { path: input.path, version: 1, size: input.content.length, created: true };
    },
  } as unknown as WorkspaceFiles;
  return { workspace, writes, reads };
}

const message = (promise: Promise<unknown>) => promise.then(() => '', (error: unknown) => (error instanceof ToolError ? error.message : `not a ToolError: ${String(error)}`));

describe('the document tools', () => {
  const workers = new DocumentWorkers();
  afterAll(() => workers.onModuleDestroy());
  const printed: Array<{ html: string; css: string; page: { size: string; margin: number } }> = [];
  const renderer = (configured: boolean) =>
    ({
      configured,
      async printPdf(input: { html: string; css: string; page: { size: string; margin: number } }) {
        printed.push(input);
        return { bytes: Buffer.from(minimalPdf([['Printed']])), pages: 1 };
      },
    }) as unknown as DesignRendererClient;
  const tools = (files: ReturnType<typeof fakeFiles>, configured = true) => new DocumentToolsService(workers, renderer(configured)).for({ files: async () => files.workspace });

  it('reads a document with its file details, within the size limit', async () => {
    const files = fakeFiles({ '/Finance/Board notes.pdf': minimalPdf([['Approve the budget']]) });
    const answer = await tools(files).read({ path: 'Finance/Board notes.pdf' });
    expect(answer.meta).toEqual({ path: '/Finance/Board notes.pdf', version: 3, format: 'pdf', size: expect.any(Number), pages: 1, shown: 'pages 1', truncated: false });
    expect(answer.text).toBe('## Page 1\n\nApprove the budget');
    expect(files.reads).toEqual([{ path: '/Finance/Board notes.pdf', maxBytes: 25 * 1024 * 1024 }]);
  }, 30_000);

  it('says which files it reads, and refuses the old formats and macros', async () => {
    const files = fakeFiles({});
    expect(await message(tools(files).read({ path: '/General/notes.md' }))).toBe('read_document reads .pdf, .docx, .xlsx, .pptx and .csv files. Use read_file for text files.');
    expect(await message(tools(files).read({ path: '/General/old.doc' }))).toContain('old binary Office format');
    expect(await message(tools(files).read({ path: '/General/model.xlsm' }))).toContain('hold macros');
    expect(files.reads).toEqual([]);
  });

  it('passes on what the document says is wrong, as a tool error', async () => {
    const files = fakeFiles({ '/General/broken.docx': 'not a zip' });
    expect(await message(tools(files).read({ path: '/General/broken.docx' }))).toBe("This file isn't a .docx file: it isn't a zip archive.");
    const ok = fakeFiles({ '/General/memo.docx': docxFile(p('Hello')) });
    expect(await message(tools(ok).read({ path: '/General/memo.docx', pages: '2' }))).toContain('no fixed pages');
  }, 30_000);

  it('saves a conversion as a new file with its media type, naming its source', async () => {
    const files = fakeFiles({ '/Finance/update.md': '# Investor update\n\nRevenue grew 40%.' });
    const saved = await tools(files).convert({ path: '/Finance/update.md', to: 'docx', outputPath: '/Finance/Investor update.docx' });
    expect(saved).toEqual({ path: '/Finance/Investor update.docx', version: 1, size: expect.any(Number), created: true, from: '/Finance/update.md', format: 'docx' });
    expect(files.writes).toHaveLength(1);
    expect(files.writes[0]!.mediaType).toBe(MEDIA_TYPES.docx);
    expect(Buffer.from(files.writes[0]!.content as Uint8Array).subarray(0, 2).toString()).toBe('PK');
    expect(files.reads[0]!.maxBytes).toBe(5 * 1024 * 1024);
  }, 30_000);

  it('prints PDFs through the renderer, on the page size asked for', async () => {
    const files = fakeFiles({ '/Finance/update.html': '<h1>Investor update</h1><p>Revenue grew.</p>' });
    const saved = await tools(files).convert({ path: '/Finance/update.html', to: 'pdf', outputPath: '/Finance/update.pdf', pageSize: 'a4' });
    expect(saved).toMatchObject({ path: '/Finance/update.pdf', format: 'pdf', pages: 1, from: '/Finance/update.html' });
    expect(printed.at(-1)!.page).toEqual({ size: 'a4', margin: 72 });
    expect(printed.at(-1)!.html).toContain('<h1>Investor update</h1>');
    expect(files.writes[0]!.mediaType).toBe('application/pdf');
  }, 30_000);

  it('checks a conversion before reading anything', async () => {
    const files = fakeFiles({ '/Finance/data.csv': 'a,b\n1,2' });
    const convert = (input: Parameters<ReturnType<typeof tools>['convert']>[0], configured = true) => message(tools(files, configured).convert(input));
    expect(await convert({ path: '/Finance/data.xlsx', to: 'pdf', outputPath: '/Finance/a.pdf' })).toContain('converts Markdown (.md), HTML (.html)');
    expect(await convert({ path: '/Finance/data.csv', to: 'docx', outputPath: '/Finance/a.docx' })).toBe('data.csv can become .xlsx, not .docx.');
    expect(await convert({ path: '/Finance/data.csv', to: 'xlsx', outputPath: '/Finance/a.csv' })).toBe('outputPath must end in .xlsx, such as /Finance/a.xlsx.');
    expect(await convert({ path: '/Finance/a.md', to: 'docx', outputPath: '/Finance/a.docx', pageSize: 'a4' })).toBe('pageSize is for PDFs only.');
    expect(await convert({ path: '/Finance/a.md', to: 'pdf', outputPath: '/Finance/a.pdf' }, false)).toContain("PDFs can't be made on this server");
    expect(files.reads).toEqual([]);
    expect(await convert({ path: '/Finance/data.csv', to: 'xlsx', outputPath: '/Finance/data.xlsx' })).toBe('');
  }, 30_000);

  it('converts only UTF-8 text', async () => {
    const files = fakeFiles({ '/General/notes.md': new Uint8Array([0xff, 0xfe, 0x00, 0x41]) });
    expect(await message(tools(files).convert({ path: '/General/notes.md', to: 'docx', outputPath: '/General/notes.docx' }))).toBe("/General/notes.md isn't UTF-8 text, so it can't be converted.");
  });
});

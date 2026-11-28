import { Injectable } from '@nestjs/common';
import { DesignRendererClient } from '../../design-export/services/design-renderer.client.js';
import { decodeText, normalizePath, ToolError } from '../../mcp/lib/paths.js';
import type { WorkspaceFiles } from '../../mcp/lib/workspace-files.js';
import type { DocumentToolset } from '../lib/document-tools.js';
import { CONVERSIONS, DocumentError, extensionOf, formatList, LIMITS, MEDIA_TYPES, type OutputFormat, readFormatOf, refusalFor, sourceKindOf } from '../lib/formats.js';
import { PAGE_MARGIN, type PageSize } from '../lib/print-html.js';
import type { ReadOptions } from '../lib/read-types.js';
import { DocumentWorkers } from './document-workers.service.js';

/** A document problem the agent can act on, as a tool error. */
async function told<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DocumentError) throw new ToolError(error.message);
    throw error;
  }
}

const nameOf = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;
const stem = (name: string) => name.replace(/\.[^.]+$/, '') || name;

/**
 * read_document and convert_document (contracts/documents.md) for one MCP request: the file tools'
 * WorkspaceFiles (the person's storage token, a task run's team folder, a run's write scope and
 * the repo folders' guard) for the bytes, document workers for the parsing and writing, and the
 * design renderer for PDFs.
 */
@Injectable()
export class DocumentToolsService {
  constructor(
    private readonly workers: DocumentWorkers,
    private readonly renderer: DesignRendererClient,
  ) {}

  for(options: { files: () => Promise<WorkspaceFiles> }): DocumentToolset {
    return {
      read: (input) => this.read(options.files, input),
      convert: (input) => this.convert(options.files, input),
    };
  }

  private async read(open: () => Promise<WorkspaceFiles>, input: { path: string } & ReadOptions) {
    const path = normalizePath(input.path);
    const format = readFormatOf(path);
    if (!format) {
      throw new ToolError(refusalFor(path) ?? 'read_document reads .pdf, .docx, .xlsx, .pptx and .csv files. Use read_file for text files.');
    }
    const files = await open();
    const { meta, bytes } = await files.readBytes({ path, maxBytes: LIMITS.fileBytes });
    const options: ReadOptions = {
      ...(input.pages !== undefined ? { pages: input.pages } : {}),
      ...(input.sheet !== undefined ? { sheet: input.sheet } : {}),
      ...(input.rows !== undefined ? { rows: input.rows } : {}),
      ...(input.offset !== undefined ? { offset: input.offset } : {}),
    };
    const answer = await told(() => this.workers.read({ format, bytes: new Uint8Array(bytes), name: nameOf(meta.path), options }));
    const { format: _format, ...details } = answer.meta;
    return { meta: { path: meta.path, version: meta.version, format, size: meta.size, ...details }, text: answer.text };
  }

  private async convert(open: () => Promise<WorkspaceFiles>, input: { path: string; to: OutputFormat; outputPath: string; pageSize?: PageSize }) {
    const path = normalizePath(input.path);
    const outputPath = normalizePath(input.outputPath);
    const kind = sourceKindOf(path);
    if (!kind) throw new ToolError('convert_document converts Markdown (.md), HTML (.html), text (.txt), CSV (.csv) or JSON (.json) files. Write the content to one with write_file first.');
    if (!CONVERSIONS[kind].includes(input.to)) {
      throw new ToolError(`${nameOf(path)} can become ${formatList(CONVERSIONS[kind])}, not .${input.to}.`);
    }
    if (extensionOf(outputPath) !== input.to) throw new ToolError(`outputPath must end in .${input.to}, such as ${outputPath.replace(/\.[^./]*$/, '')}.${input.to}.`);
    if (input.pageSize && input.to !== 'pdf') throw new ToolError('pageSize is for PDFs only.');
    if (input.to === 'pdf' && !this.renderer.configured) {
      throw new ToolError("PDFs can't be made on this server: the design renderer isn't set up (DESIGN_RENDERER_URL). .docx, .xlsx and .pptx still work.");
    }

    const files = await open();
    const source = await files.readBytes({ path, maxBytes: LIMITS.sourceBytes });
    const text = decodeText(source.bytes);
    if (text === null) throw new ToolError(`${source.meta.path} isn't UTF-8 text, so it can't be converted.`);
    const title = stem(nameOf(outputPath));
    const converted = await told(() => this.workers.convert({ kind, to: input.to, source: text, title }));

    let bytes: Uint8Array;
    const counts: { pages?: number; slides?: number; sheets?: number } = {};
    if (converted.kind === 'print') {
      const printed = await this.renderer.printPdf({ html: converted.html, css: converted.css, page: { size: input.pageSize ?? 'letter', margin: PAGE_MARGIN } });
      bytes = printed.bytes;
      if (printed.pages !== null) counts.pages = printed.pages;
    } else {
      bytes = converted.bytes;
      if (converted.slides !== undefined) counts.slides = converted.slides;
      if (converted.sheets !== undefined) counts.sheets = converted.sheets;
    }
    if (bytes.length > LIMITS.outputBytes) throw new ToolError(`The ${input.to} file would be larger than ${LIMITS.outputBytes / 1024 / 1024} MiB, so it wasn't saved.`);
    const saved = await files.writeFile({ path: outputPath, content: bytes, mediaType: MEDIA_TYPES[input.to] });
    // `from` names the source, so the built-in agent's changed paths leave it out.
    return { path: saved.path, version: saved.version, size: saved.size, created: saved.created, from: source.meta.path, format: input.to, ...counts };
  }
}

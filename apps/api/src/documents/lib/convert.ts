// convert_document's work in a worker thread (contracts/documents.md, "convert_document"): the
// source text into blocks, slides or sheets, then a .docx, .xlsx or .pptx file, or the HTML the
// design renderer prints to a PDF. Framework-free.
import type { Block } from './blocks.js';
import { CONVERSIONS, DocumentError, formatList, LIMITS, type OutputFormat, type SourceKind } from './formats.js';
import { htmlBlocks } from './html.js';
import { markdownBlocks, markdownSlides, textBlocks } from './markdown.js';
import { PRINT_CSS, printHtml } from './print-html.js';
import { csvSheets, jsonSheets } from './tables.js';
import { writeDocx } from './write-docx.js';
import { writePptx } from './write-pptx.js';
import { writeXlsx } from './write-xlsx.js';

export interface ConvertJob {
  kind: SourceKind;
  to: OutputFormat;
  source: string;
  /** The output's name without its extension: the file's title, and a CSV's sheet name. */
  title: string;
}

export type Converted =
  | { kind: 'file'; bytes: Uint8Array; slides?: number; sheets?: number }
  /** For the renderer: one artboard of HTML and its stylesheet. */
  | { kind: 'print'; html: string; css: string };

const KIND_NAMES: Record<SourceKind, string> = { markdown: 'Markdown', html: 'HTML', text: 'text', csv: 'CSV', json: 'JSON' };

function blocksOf(kind: SourceKind, source: string): Block[] {
  if (kind === 'markdown') return markdownBlocks(source);
  if (kind === 'html') return htmlBlocks(source);
  return textBlocks(source);
}

export async function convertDocument(job: ConvertJob): Promise<Converted> {
  if (!CONVERSIONS[job.kind].includes(job.to)) {
    throw new DocumentError(`This ${KIND_NAMES[job.kind]} file can become ${formatList(CONVERSIONS[job.kind])}, not .${job.to}.`);
  }
  if (job.to === 'xlsx') {
    const sheets = job.kind === 'csv' ? csvSheets(job.source, job.title) : jsonSheets(job.source, job.title);
    return { kind: 'file', bytes: writeXlsx(sheets), sheets: sheets.length };
  }
  if (job.to === 'pptx') {
    const slides = markdownSlides(job.source);
    if (!slides.length) throw new DocumentError('The Markdown has no slides: write each slide\'s content, with a line of --- between slides.');
    if (slides.length > LIMITS.slides) throw new DocumentError(`At most ${LIMITS.slides} slides: this Markdown has ${slides.length}.`);
    return { kind: 'file', bytes: await writePptx(slides, job.title), slides: slides.length };
  }
  const blocks = blocksOf(job.kind, job.source);
  if (!blocks.length) throw new DocumentError('The source has no text to convert.');
  if (job.to === 'docx') return { kind: 'file', bytes: await writeDocx(blocks, job.title) };
  return { kind: 'print', html: printHtml(blocks), css: PRINT_CSS };
}

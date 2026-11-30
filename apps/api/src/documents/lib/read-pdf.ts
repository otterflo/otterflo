// PDFs, read with pdf.js (unpdf's serverless build, pure JavaScript): eval off, no fonts loaded,
// nothing fetched. Page by page, each page's text as pdf.js lays out its lines
// (contracts/documents.md, "read_document"). Framework-free.
import { getDocumentProxy } from 'unpdf';
import { formatRanges, parseRanges, TextBudget } from './blocks.js';
import { DocumentError, LIMITS } from './formats.js';
import type { ReadAnswer, ReadMode, ReadOptions } from './read-types.js';

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;
interface TextItem {
  str: string;
  hasEOL: boolean;
  transform: number[];
  height: number;
}

/** pdf.js's settings for files nobody vouches for. */
const SAFE_OPTIONS = {
  isEvalSupported: false,
  disableFontFace: true,
  useSystemFonts: false,
  useWorkerFetch: false,
  stopAtErrors: false,
  disableAutoFetch: true,
  disableStream: true,
  disableRange: true,
  enableXfa: false,
  isOffscreenCanvasSupported: false,
  isImageDecoderSupported: false,
  verbosity: 0,
};

async function open(bytes: Uint8Array): Promise<PdfDocument> {
  try {
    // pdf.js takes the buffer over: it gets a copy, so the caller's bytes stay readable.
    return await getDocumentProxy(new Uint8Array(bytes), SAFE_OPTIONS as never);
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    if (name === 'PasswordException') throw new DocumentError('This PDF is password-protected, so it can\'t be read.');
    throw new DocumentError("This PDF can't be read: it may be damaged.");
  }
}

/** One page's text: lines as pdf.js ends them, with a blank line where the text jumps down. */
export async function pageText(pdf: PdfDocument, number: number): Promise<string> {
  const page = await pdf.getPage(number);
  try {
    const content = await page.getTextContent();
    let out = '';
    let lineStart = true;
    let lastY: number | null = null;
    let lastHeight = 0;
    for (const raw of content.items) {
      if (!raw || typeof raw !== 'object' || !('str' in raw)) continue;
      const item = raw as unknown as TextItem;
      const y = item.transform?.[5] ?? 0;
      const height = Math.abs(item.transform?.[3] ?? 0) || item.height || 10;
      if (lineStart && lastY !== null && Math.abs(lastY - y) > 1.8 * Math.max(height, lastHeight)) out += '\n';
      if (lineStart) {
        lastY = y;
        lastHeight = height;
      }
      out += item.str;
      lineStart = item.hasEOL;
      if (item.hasEOL) out += '\n';
    }
    return out
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } finally {
    page.cleanup();
  }
}

export async function readPdf(bytes: Uint8Array, options: ReadOptions, mode: ReadMode): Promise<ReadAnswer> {
  if (options.sheet !== undefined || options.rows !== undefined) throw new DocumentError('sheet and rows are for spreadsheets. Use pages to pick PDF pages.');
  if (options.offset !== undefined) throw new DocumentError('offset is for .docx files. Use pages to pick PDF pages.');
  const pdf = await open(bytes);
  try {
    const total = pdf.numPages;
    if (mode === 'index') {
      const budget = new TextBudget(LIMITS.indexChars);
      for (let n = 1; n <= total; n++) {
        const text = await pageText(pdf, n);
        if (text && !budget.add(text)) {
          budget.addCut(text);
          break;
        }
      }
      return { meta: { format: 'pdf', pages: total, shown: 'text', truncated: budget.cut }, text: budget.text() };
    }

    let asked: number[];
    if (options.pages !== undefined) {
      const parsed = parseRanges(options.pages, total);
      if (!parsed) throw new DocumentError(`pages must be page numbers and ranges, such as "3" or "2-5". This PDF has ${total} pages.`);
      if (!parsed.length) throw new DocumentError(`This PDF has ${total} page${total === 1 ? '' : 's'}.`);
      asked = parsed;
    } else {
      asked = Array.from({ length: total }, (_, i) => i + 1);
    }
    const capped = asked.slice(0, LIMITS.pdfPagesPerAnswer);
    const budget = new TextBudget(LIMITS.answerChars);
    const shown: number[] = [];
    let blank = 0;
    let cutInside = false;
    for (const number of capped) {
      const text = await pageText(pdf, number);
      if (!text) blank++;
      const section = `## Page ${number}\n\n${text || '(No text on this page.)'}`;
      if (budget.add(section)) {
        shown.push(number);
        continue;
      }
      if (budget.empty) {
        budget.addCut(section);
        shown.push(number);
        cutInside = true;
      }
      break;
    }
    const rest = asked.filter((n) => !shown.includes(n) || (cutInside && n === shown.at(-1)));
    const truncated = rest.length > 0;
    const notes: string[] = [];
    if (cutInside) notes.push(`Page ${shown.at(-1)} was cut at ${LIMITS.answerChars.toLocaleString('en-US')} characters.`);
    if (truncated) notes.push(`Read on with pages "${formatRanges(rest).replace(/ /g, '')}".`);
    if (shown.length && blank === shown.length) notes.push('These pages have no text layer (a scan?): there is no OCR, so nothing could be read.');
    return {
      meta: {
        format: 'pdf',
        pages: total,
        shown: shown.length ? `pages ${formatRanges(shown)}` : 'nothing',
        truncated,
        ...(notes.length ? { note: notes.join(' ') } : {}),
      },
      text: budget.text(),
    };
  } finally {
    await pdf.loadingTask.destroy().catch(() => undefined);
  }
}

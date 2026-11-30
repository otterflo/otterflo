// Markdown slides into a .pptx deck, with pptxgenjs: 16:9, a title per slide from its first
// heading, title slides for a title and at most one line, text and bullets in one box sized to
// fit, tables as tables, and "Notes:" paragraphs as speaker notes (contracts/documents.md,
// "convert_document"). Framework-free.
import pptxgen from 'pptxgenjs';
import { type Block, type Inline, inlineText } from './blocks.js';

// pptxgenjs ships ESM at runtime but CommonJS-style types: its default export is the class either way.
type PptxClass = typeof pptxgen.default;
const PptxGenJS: PptxClass = ((pptxgen as unknown as { default?: PptxClass }).default ?? pptxgen) as PptxClass;
type TextRun = pptxgen.default.TextProps;
type TableRow = pptxgen.default.TableRow;

/** LAYOUT_WIDE, in inches. */
const WIDTH = 13.333;
const HEIGHT = 7.5;
const MARGIN = 0.6;
const BODY_TOP = 1.45;
const BODY_BOTTOM = HEIGHT - 0.5;
const INK = '1F1F1F';
const TITLE_MASTER = 'OTTERFLO_TITLE';
const CONTENT_MASTER = 'OTTERFLO_CONTENT';
const MUTED = '595959';

export interface SlideParts {
  title: string;
  blocks: Block[];
  notes: string;
}

/** A slide's title (its first heading), its other blocks, and its "Notes:" paragraphs. */
export function slideParts(blocks: readonly Block[]): SlideParts {
  let title = '';
  const rest: Block[] = [];
  const notes: string[] = [];
  for (const block of blocks) {
    if (!title && block.type === 'heading') {
      title = inlineText(block.inlines).replace(/\s+/g, ' ').trim();
      continue;
    }
    if (block.type === 'paragraph') {
      const text = inlineText(block.inlines);
      const match = /^\s*notes?:\s*/i.exec(text);
      if (match) {
        notes.push(text.slice(match[0].length).trim());
        continue;
      }
    }
    if (block.type !== 'rule') rest.push(block);
  }
  return { title, blocks: rest, notes: notes.filter(Boolean).join('\n') };
}

function runsOf(inlines: readonly Inline[], base: TextRun['options'] = {}): TextRun[] {
  const out: TextRun[] = [];
  for (const inline of inlines) {
    const lines = inline.text.split('\n');
    lines.forEach((line, index) => {
      out.push({
        text: line,
        options: {
          ...base,
          ...(inline.bold ? { bold: true } : {}),
          ...(inline.italic ? { italic: true } : {}),
          ...(inline.strike ? { strike: 'sngStrike' as const } : {}),
          ...(inline.code ? { fontFace: 'Courier New' } : {}),
          ...(inline.link ? { hyperlink: { url: inline.link } } : {}),
          ...(index < lines.length - 1 ? { softBreakBefore: false, breakLine: true } : {}),
        },
      });
    });
  }
  return out;
}

/** One paragraph's runs: paragraph options on the first, a line break after the last. */
function paragraph(runs: TextRun[], first: TextRun['options']): TextRun[] {
  if (!runs.length) runs = [{ text: '', options: {} }];
  runs[0] = { ...runs[0]!, options: { ...runs[0]!.options, ...first } };
  runs[runs.length - 1] = { ...runs.at(-1)!, options: { ...runs.at(-1)!.options, breakLine: true } };
  return runs;
}

/** Text blocks as the runs of one text box, with the number of lines they take at `fontSize`. */
function textRuns(blocks: readonly Block[], fontSize: number): { runs: TextRun[]; lines: number } {
  const perLine = Math.max(20, Math.floor(((WIDTH - 2 * MARGIN) * 72) / (fontSize * 0.52)));
  const count = (text: string, indent = 0) => text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil((line.length + indent) / perLine)), 0);
  const runs: TextRun[] = [];
  let lines = 0;
  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        runs.push(...paragraph(runsOf(block.inlines, { bold: true }), { paraSpaceBefore: 6 }));
        lines += count(inlineText(block.inlines)) + 0.3;
        break;
      case 'paragraph':
        runs.push(...paragraph(runsOf(block.inlines), { paraSpaceAfter: 6 }));
        lines += count(inlineText(block.inlines)) + 0.3;
        break;
      case 'list':
        for (const item of block.items) {
          runs.push(...paragraph(runsOf(item.inlines), { bullet: item.ordered ? { type: 'number' } : true, indentLevel: item.level, paraSpaceAfter: 4 }));
          lines += count(inlineText(item.inlines), 4 + item.level * 4) + 0.2;
        }
        break;
      case 'code':
        for (const line of block.text.split('\n')) {
          runs.push(...paragraph([{ text: line || ' ', options: { fontFace: 'Courier New', fontSize: Math.max(10, fontSize - 4) } }], {}));
          lines += count(line);
        }
        break;
      case 'quote': {
        const inner = textRuns(block.blocks, fontSize);
        runs.push(...inner.runs.map((run) => ({ ...run, options: { ...run.options, italic: true, color: MUTED } })));
        lines += inner.lines;
        break;
      }
      default:
        break;
    }
  }
  return { runs, lines };
}

function tableRows(rows: string[][], header: boolean, fontSize: number): TableRow[] {
  const width = Math.max(1, ...rows.map((row) => row.length));
  return rows.map((row, index) =>
    Array.from({ length: width }, (_, column) => ({
      text: row[column] ?? '',
      options: { fontSize, ...(header && index === 0 ? { bold: true, fill: { color: 'F2F2F2' } } : {}) },
    })),
  );
}

/** The body's pieces: runs of text blocks between tables, each with the height it needs. */
function layout(blocks: readonly Block[], fontSize: number) {
  const pieces: Array<{ kind: 'text'; blocks: Block[] } | { kind: 'table'; rows: string[][]; header: boolean }> = [];
  for (const block of blocks) {
    if (block.type === 'table') pieces.push({ kind: 'table', rows: block.rows, header: block.header });
    else if (pieces.at(-1)?.kind === 'text') (pieces.at(-1) as { blocks: Block[] }).blocks.push(block);
    else pieces.push({ kind: 'text', blocks: [block] });
  }
  const tableFont = Math.max(10, fontSize - 6);
  const heights = pieces.map((piece) =>
    piece.kind === 'text' ? (textRuns(piece.blocks, fontSize).lines * fontSize * 1.25) / 72 + 0.15 : piece.rows.length * ((tableFont * 1.9) / 72) + 0.2,
  );
  return { pieces, heights, total: heights.reduce((a, b) => a + b, 0), tableFont };
}

export async function writePptx(slides: readonly Block[][], title: string): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = title;
  pptx.company = '';
  pptx.author = 'Otterflo';
  // Titles go in real title placeholders, so PowerPoint's outline, its accessibility checks and
  // read_document find them.
  pptx.defineSlideMaster({
    title: TITLE_MASTER,
    background: { color: 'FFFFFF' },
    objects: [
      { placeholder: { options: { name: 'title', type: 'title', x: MARGIN, y: 2.3, w: WIDTH - 2 * MARGIN, h: 1.5, fontSize: 40, bold: true, color: INK, align: 'center', valign: 'bottom' }, text: '' } },
    ],
  });
  pptx.defineSlideMaster({
    title: CONTENT_MASTER,
    background: { color: 'FFFFFF' },
    objects: [
      { placeholder: { options: { name: 'title', type: 'title', x: MARGIN, y: 0.35, w: WIDTH - 2 * MARGIN, h: 0.9, fontSize: 30, bold: true, color: INK, valign: 'middle' }, text: '' } },
    ],
  });
  for (const blocks of slides) {
    const parts = slideParts(blocks);
    const onlyLine = parts.blocks.length === 1 && parts.blocks[0]!.type === 'paragraph' && inlineText(parts.blocks[0]!.inlines).length <= 120;
    const titleSlide = !!parts.title && (parts.blocks.length === 0 || onlyLine);
    const slide = pptx.addSlide({ masterName: titleSlide ? TITLE_MASTER : CONTENT_MASTER });
    if (parts.notes) slide.addNotes(parts.notes);
    if (titleSlide) {
      slide.addText(parts.title, { placeholder: 'title', fit: 'shrink' });
      if (onlyLine) {
        const line = parts.blocks[0] as Extract<Block, { type: 'paragraph' }>;
        slide.addText(runsOf(line.inlines), { x: MARGIN, y: 4.0, w: WIDTH - 2 * MARGIN, h: 1, fontSize: 20, color: MUTED, align: 'center', valign: 'top' });
      }
      continue;
    }
    if (parts.title) slide.addText(parts.title, { placeholder: 'title', fit: 'shrink' });
    const top = parts.title ? BODY_TOP : 0.5;
    const room = BODY_BOTTOM - top;
    // The largest of these sizes that fits; the smallest shrinks on open past that.
    let fontSize = 20;
    let plan = layout(parts.blocks, fontSize);
    for (const size of [18, 16, 14, 12]) {
      if (plan.total <= room) break;
      fontSize = size;
      plan = layout(parts.blocks, fontSize);
    }
    const scale = plan.total > room ? room / plan.total : 1;
    let y = top;
    plan.pieces.forEach((piece, index) => {
      const h = Math.max(0.4, plan.heights[index]! * scale);
      if (piece.kind === 'text') {
        const { runs } = textRuns(piece.blocks, fontSize);
        slide.addText(runs, { x: MARGIN, y, w: WIDTH - 2 * MARGIN, h, fontSize, color: INK, valign: 'top', fit: 'shrink' });
      } else {
        slide.addTable(tableRows(piece.rows, piece.header, plan.tableFont), {
          x: MARGIN,
          y,
          w: WIDTH - 2 * MARGIN,
          fontSize: plan.tableFont,
          color: INK,
          border: { type: 'solid', pt: 0.5, color: 'BFBFBF' },
          margin: 0.05,
          autoPage: false,
        });
      }
      y += h;
    });
  }
  const written = await pptx.write({ outputType: 'nodebuffer', compression: true });
  return new Uint8Array(Buffer.isBuffer(written) ? written : Buffer.from(written as ArrayBuffer));
}

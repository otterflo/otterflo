// .pptx files: the slides in the deck's order, each with its title, its text boxes (lists for
// body placeholders and bulleted paragraphs), its tables and its speaker notes
// (contracts/documents.md, "read_document"). Framework-free.
import { type Block, blockMarkdown, blockPlainText, formatRanges, type ListItem, parseRanges, plain, TextBudget } from './blocks.js';
import { DocumentError, LIMITS } from './formats.js';
import type { ReadAnswer, ReadMode, ReadOptions } from './read-types.js';
import { attr, readRels, walkXml } from './xml.js';
import { OfficeZip, relsPathOf, resolveTarget } from './zip.js';

const PRESENTATION = 'ppt/presentation.xml';

/** Placeholders that repeat on every slide and say nothing of its own. */
const CHROME = new Set(['sldNum', 'dt', 'ftr', 'hdr', 'sldImg']);

export interface Slide {
  title: string;
  blocks: Block[];
  notes: string;
}

/** The slides' parts, in the deck's order. */
function slideParts(zip: OfficeZip): string[] {
  const xml = zip.textOf(PRESENTATION);
  if (xml === null) throw new DocumentError("This isn't a .pptx file: it has no ppt/presentation.xml.");
  const rels = readRels(zip.textOf(relsPathOf(PRESENTATION)));
  const parts: string[] = [];
  walkXml(xml, {
    open(name, attrs) {
      if (name !== 'p:sldId') return;
      const rel = rels.get(attr(attrs, 'r:id') ?? '');
      if (rel && !rel.external) parts.push(resolveTarget(PRESENTATION, rel.target));
    },
  });
  if (parts.length > 5000) throw new DocumentError('This deck has more than 5,000 slides, so it isn\'t read.');
  return parts;
}

interface Shape {
  placeholder: string | null;
  paragraphs: Array<{ text: string; level: number; bullet: boolean }>;
}

/** A slide's (or a notes page's) shapes and tables, in order. */
export function slideContent(xml: string): { shapes: Shape[]; tables: string[][][]; order: Array<{ kind: 'shape' | 'table'; index: number }> } {
  const shapes: Shape[] = [];
  const tables: string[][][] = [];
  const order: Array<{ kind: 'shape' | 'table'; index: number }> = [];
  let shape: Shape | null = null;
  let paragraph: { text: string; level: number; bullet: boolean } | null = null;
  let table: string[][] | null = null;
  let row: string[] | null = null;
  let cell: string[] | null = null;
  let inText = false;
  let skip = 0;

  walkXml(xml, {
    open(name, attrs) {
      if (skip || name === 'mc:Fallback') {
        skip++;
        return;
      }
      switch (name) {
        case 'p:sp':
          shape = { placeholder: null, paragraphs: [] };
          break;
        case 'p:ph':
          if (shape) shape.placeholder = attrs.type ?? 'body';
          break;
        case 'a:tbl':
          table = [];
          break;
        case 'a:tr':
          row = [];
          break;
        case 'a:tc':
          cell = [];
          break;
        case 'a:p':
          paragraph = { text: '', level: 0, bullet: false };
          break;
        case 'a:pPr':
          if (paragraph) paragraph.level = Math.min(Number(attrs.lvl ?? 0) || 0, 8);
          break;
        case 'a:buChar':
        case 'a:buAutoNum':
          if (paragraph) paragraph.bullet = true;
          break;
        case 'a:t':
          inText = true;
          break;
        case 'a:br':
          if (paragraph) paragraph.text += ' ';
          break;
      }
    },
    text(value) {
      if (!skip && inText && paragraph) paragraph.text += value;
    },
    close(name) {
      if (skip) {
        skip--;
        return;
      }
      switch (name) {
        case 'a:t':
          inText = false;
          break;
        case 'a:p': {
          const text = paragraph?.text.replace(/\s+/g, ' ').trim();
          if (paragraph && text) {
            if (cell) cell.push(text);
            else shape?.paragraphs.push({ ...paragraph, text });
          }
          paragraph = null;
          break;
        }
        case 'a:tc':
          if (row && cell) row.push(cell.join(' '));
          cell = null;
          break;
        case 'a:tr':
          if (table && row) table.push(row);
          row = null;
          break;
        case 'a:tbl':
          if (table?.some((r) => r.some(Boolean))) {
            order.push({ kind: 'table', index: tables.length });
            tables.push(table);
          }
          table = null;
          break;
        case 'p:sp':
          if (shape?.paragraphs.length && !CHROME.has(shape.placeholder ?? '')) {
            order.push({ kind: 'shape', index: shapes.length });
            shapes.push(shape);
          }
          shape = null;
          break;
      }
    },
  });
  return { shapes, tables, order };
}

const isTitle = (placeholder: string | null) => placeholder === 'title' || placeholder === 'ctrTitle';

export function readSlide(slideXml: string, notesXml: string | null): Slide {
  const { shapes, tables, order } = slideContent(slideXml);
  const titleShape = shapes.find((shape) => isTitle(shape.placeholder));
  const title = titleShape ? titleShape.paragraphs.map((p) => p.text).join(' ') : '';
  const blocks: Block[] = [];
  for (const item of order) {
    if (item.kind === 'table') {
      blocks.push({ type: 'table', rows: tables[item.index]!, header: true });
      continue;
    }
    const shape = shapes[item.index]!;
    if (shape === titleShape) continue;
    // Body placeholders are bulleted by the layout; other text boxes only where they say so.
    const listy = shape.placeholder === 'body' || shape.placeholder === 'obj';
    let list: ListItem[] = [];
    const flush = () => {
      if (list.length) blocks.push({ type: 'list', items: list });
      list = [];
    };
    for (const paragraph of shape.paragraphs) {
      if (listy || paragraph.bullet) list.push({ inlines: plain(paragraph.text), level: paragraph.level, ordered: false });
      else {
        flush();
        blocks.push({ type: 'paragraph', inlines: plain(paragraph.text) });
      }
    }
    flush();
  }
  let notes = '';
  if (notesXml) {
    const content = slideContent(notesXml);
    notes = content.shapes
      .filter((shape) => shape.placeholder === 'body')
      .flatMap((shape) => shape.paragraphs.map((p) => p.text))
      .join(' ');
  }
  return { title, blocks, notes };
}

function slideAt(zip: OfficeZip, part: string): Slide {
  const xml = zip.textOf(part);
  if (xml === null) return { title: '', blocks: [], notes: '' };
  const rels = readRels(zip.textOf(relsPathOf(part)));
  const notesRel = [...rels.values()].find((rel) => !rel.external && /\/notesSlide$/.test(rel.type));
  return readSlide(xml, notesRel ? zip.textOf(resolveTarget(part, notesRel.target)) : null);
}

export function slideMarkdown(number: number, slide: Slide): string {
  const parts = [`## Slide ${number}${slide.title ? `: ${slide.title}` : ''}`, ...slide.blocks.map(blockMarkdown)];
  if (slide.notes) parts.push(`> Notes: ${slide.notes}`);
  return parts.join('\n\n');
}

export function readPptx(bytes: Uint8Array, options: ReadOptions, mode: ReadMode): ReadAnswer {
  if (options.sheet !== undefined || options.rows !== undefined) throw new DocumentError('sheet and rows are for spreadsheets. Use pages to pick slides.');
  if (options.offset !== undefined) throw new DocumentError('offset is for .docx files. Use pages to pick slides.');
  const zip = new OfficeZip(bytes);
  const parts = slideParts(zip);
  const total = parts.length;

  if (mode === 'index') {
    const budget = new TextBudget(LIMITS.indexChars);
    for (const part of parts) {
      const slide = slideAt(zip, part);
      const text = [slide.title, ...slide.blocks.map(blockPlainText), slide.notes].filter(Boolean).join('\n');
      if (text && !budget.add(text)) {
        budget.addCut(text);
        break;
      }
    }
    return { meta: { format: 'pptx', slides: total, shown: 'text', truncated: budget.cut }, text: budget.text() };
  }

  let asked: number[];
  if (options.pages !== undefined) {
    const parsed = parseRanges(options.pages, total);
    if (!parsed) throw new DocumentError(`pages must be slide numbers and ranges, such as "3" or "2-5". This deck has ${total} slides.`);
    if (!parsed.length) throw new DocumentError(`This deck has ${total} slide${total === 1 ? '' : 's'}.`);
    asked = parsed;
  } else {
    asked = Array.from({ length: total }, (_, i) => i + 1);
  }
  const budget = new TextBudget(LIMITS.answerChars);
  const shown: number[] = [];
  let cutInside = false;
  for (const number of asked.slice(0, LIMITS.slidesPerAnswer)) {
    const section = slideMarkdown(number, slideAt(zip, parts[number - 1]!));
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
  const shownSet = new Set(shown);
  const rest = asked.filter((n) => !shownSet.has(n) || (cutInside && n === shown.at(-1)));
  const notes: string[] = [];
  if (cutInside) notes.push(`Slide ${shown.at(-1)} was cut at ${LIMITS.answerChars.toLocaleString('en-US')} characters.`);
  if (rest.length) notes.push(`Read on with pages "${formatRanges(rest).replace(/ /g, '')}".`);
  if (!total) notes.push('This deck has no slides.');
  return {
    meta: {
      format: 'pptx',
      slides: total,
      shown: shown.length ? `slides ${formatRanges(shown)}` : 'nothing',
      truncated: rest.length > 0,
      ...(notes.length ? { note: notes.join(' ') } : {}),
    },
    text: budget.text(),
  };
}

// .docx files: the body of word/document.xml in order, as headings (from the styles' names and
// outline levels), paragraphs, lists (from numbering.xml) and tables. Deleted runs, field codes
// and fallback copies of text boxes are left out (contracts/documents.md, "read_document").
// Framework-free.
import { type Block, blockMarkdown, blockPlainText, type ListItem, plain, TextBudget } from './blocks.js';
import { DocumentError, LIMITS } from './formats.js';
import type { ReadAnswer, ReadMode, ReadOptions } from './read-types.js';
import { attr, walkXml } from './xml.js';
import { OfficeZip } from './zip.js';

interface StyleInfo {
  level: number | null;
  list: boolean;
}

/** Heading levels by style id: from the style's name ("heading 2", "Title") or its outline level. */
export function readStyles(xml: string | null): Map<string, StyleInfo> {
  const styles = new Map<string, StyleInfo>();
  if (!xml) return styles;
  let current: { id: string; name: string; outline: number | null } | null = null;
  walkXml(xml, {
    open(name, attrs) {
      if (name === 'w:style') current = { id: attr(attrs, 'w:styleId') ?? '', name: '', outline: null };
      else if (current && name === 'w:name') current.name = (attr(attrs, 'w:val') ?? '').toLowerCase();
      else if (current && name === 'w:outlineLvl') {
        const level = Number(attr(attrs, 'w:val'));
        if (Number.isInteger(level) && level >= 0 && level < 9) current.outline = level + 1;
      }
    },
    close(name) {
      if (name !== 'w:style' || !current) return;
      const heading = /^heading (\d)$/.exec(current.name);
      const level = current.name === 'title' ? 1 : heading ? Number(heading[1]) : current.outline;
      styles.set(current.id, { level, list: current.name.startsWith('list') });
      current = null;
    },
  });
  return styles;
}

/** Whether each list (numId) at each level counts (decimal, letters…) or bullets. */
export function readNumbering(xml: string | null): (numId: string, level: number) => boolean {
  if (!xml) return () => false;
  const abstract = new Map<string, Map<number, boolean>>();
  const nums = new Map<string, string>();
  let currentAbstract: Map<number, boolean> | null = null;
  let currentLevel: number | null = null;
  let currentNum: string | null = null;
  walkXml(xml, {
    open(name, attrs) {
      if (name === 'w:abstractNum') {
        currentAbstract = new Map();
        abstract.set(attr(attrs, 'w:abstractNumId') ?? '', currentAbstract);
      } else if (name === 'w:lvl' && currentAbstract) {
        currentLevel = Number(attr(attrs, 'w:ilvl') ?? 0);
      } else if (name === 'w:numFmt' && currentAbstract && currentLevel !== null) {
        const format = attr(attrs, 'w:val') ?? 'bullet';
        currentAbstract.set(currentLevel, format !== 'bullet' && format !== 'none');
      } else if (name === 'w:num') {
        currentNum = attr(attrs, 'w:numId') ?? null;
      } else if (name === 'w:abstractNumId' && currentNum !== null) {
        nums.set(currentNum, attr(attrs, 'w:val') ?? '');
      }
    },
    close(name) {
      if (name === 'w:abstractNum') currentAbstract = null;
      else if (name === 'w:lvl') currentLevel = null;
      else if (name === 'w:num') currentNum = null;
    },
  });
  return (numId, level) => abstract.get(nums.get(numId) ?? '')?.get(level) ?? false;
}

/** Elements whose text isn't the document's text: deleted runs, fallbacks, field codes. */
const SKIPPED = new Set([
  'w:del',
  'w:moveFrom',
  'mc:Fallback',
  'w:instrText',
  'w:delText',
  'w:fldData',
  'w:footnoteReference',
  'w:endnoteReference',
  // A tracked change's old formatting, which would name the old style.
  'w:pPrChange',
  'w:rPrChange',
]);

/** The blocks of word/document.xml's body, in order. */
export function docxBlocks(documentXml: string, styles: Map<string, StyleInfo>, ordered: (numId: string, level: number) => boolean): Block[] {
  const blocks: Block[] = [];
  let skipDepth = 0;
  let paragraphDepth = 0;
  let text = '';
  let style: string | null = null;
  let numId: string | null = null;
  let level = 0;
  let inText = false;
  // Tables, innermost last. A paragraph in a table cell adds to the cell.
  const tables: Array<{ rows: string[][]; row: string[] | null; cell: string[] | null }> = [];
  let list: ListItem[] | null = null;
  let listId: string | null = null;

  const endList = () => {
    if (list?.length) blocks.push({ type: 'list', items: list });
    list = null;
  };
  const endParagraph = () => {
    const content = text.replace(/[ \t]+/g, ' ').trim();
    const table = tables.at(-1);
    if (table?.cell) {
      if (content) table.cell.push(content);
    } else if (content) {
      const info = style ? styles.get(style) : undefined;
      if (info?.level) {
        endList();
        blocks.push({ type: 'heading', level: Math.min(info.level, 6), inlines: plain(content) });
      } else if ((numId && numId !== '0') || info?.list) {
        // Another list (a numbered one after bullets) starts a list of its own.
        if (list && level === 0 && (numId ?? '') !== listId) endList();
        listId = numId ?? '';
        list ??= [];
        list.push({ inlines: plain(content), level: Math.min(level, 8), ordered: numId ? ordered(numId, level) : false });
      } else {
        endList();
        blocks.push({ type: 'paragraph', inlines: plain(content) });
      }
    }
    text = '';
    style = null;
    numId = null;
    level = 0;
  };

  walkXml(documentXml, {
    open(name, attrs) {
      if (skipDepth || SKIPPED.has(name)) {
        skipDepth++;
        return;
      }
      switch (name) {
        case 'w:p':
          // A paragraph inside a paragraph (a text box) adds to the outer one.
          if (paragraphDepth++ > 0) text += ' ';
          break;
        case 'w:pStyle':
          if (paragraphDepth === 1) style = attr(attrs, 'w:val') ?? null;
          break;
        case 'w:numId':
          if (paragraphDepth === 1) numId = attr(attrs, 'w:val') ?? null;
          break;
        case 'w:ilvl':
          if (paragraphDepth === 1) level = Number(attr(attrs, 'w:val') ?? 0) || 0;
          break;
        case 'w:t':
          inText = true;
          break;
        case 'w:tab':
          if (paragraphDepth) text += '\t';
          break;
        case 'w:br':
        case 'w:cr':
          if (paragraphDepth) text += ' ';
          break;
        case 'w:noBreakHyphen':
          text += '-';
          break;
        case 'w:tbl':
          if (!tables.length) endList();
          tables.push({ rows: [], row: null, cell: null });
          break;
        case 'w:tr':
          if (tables.at(-1)) tables.at(-1)!.row = [];
          break;
        case 'w:tc':
          if (tables.at(-1)) tables.at(-1)!.cell = [];
          break;
      }
    },
    text(value) {
      if (!skipDepth && inText) text += value;
    },
    close(name) {
      if (skipDepth) {
        skipDepth--;
        return;
      }
      switch (name) {
        case 'w:t':
          inText = false;
          break;
        case 'w:p':
          if (--paragraphDepth === 0) endParagraph();
          break;
        case 'w:tc': {
          const table = tables.at(-1);
          if (table?.cell && table.row) table.row.push(table.cell.join(' '));
          if (table) table.cell = null;
          break;
        }
        case 'w:tr': {
          const table = tables.at(-1);
          if (table?.row) table.rows.push(table.row);
          if (table) table.row = null;
          break;
        }
        case 'w:tbl': {
          const table = tables.pop()!;
          const rows = table.rows.filter((row) => row.some((cell) => cell.trim()));
          const outer = tables.at(-1);
          if (outer?.cell) {
            // A table inside a cell: its text joins the cell.
            outer.cell.push(rows.map((row) => row.join(' ')).join(' '));
          } else if (rows.length) {
            blocks.push({ type: 'table', rows, header: true });
          }
          break;
        }
      }
    },
  });
  endList();
  return blocks;
}

export function readDocx(bytes: Uint8Array, options: ReadOptions, mode: ReadMode): ReadAnswer {
  if (options.pages !== undefined) throw new DocumentError('A .docx file has no fixed pages. Use offset to read on from a character.');
  if (options.sheet !== undefined || options.rows !== undefined) throw new DocumentError('sheet and rows are for spreadsheets.');
  const zip = new OfficeZip(bytes);
  const documentXml = zip.textOf('word/document.xml');
  if (documentXml === null) throw new DocumentError("This isn't a .docx file: it has no word/document.xml.");
  const blocks = docxBlocks(documentXml, readStyles(zip.textOf('word/styles.xml')), readNumbering(zip.textOf('word/numbering.xml')));

  if (mode === 'index') {
    const budget = new TextBudget(LIMITS.indexChars);
    for (const block of blocks) {
      const text = blockPlainText(block);
      if (text && !budget.add(text)) {
        budget.addCut(text);
        break;
      }
    }
    return { meta: { format: 'docx', shown: 'text', truncated: budget.cut }, text: budget.text() };
  }

  const full = blocks.map(blockMarkdown).join('\n\n');
  const offset = options.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0) throw new DocumentError('offset is a number of characters from 0.');
  if (offset > 0 && offset >= full.length) throw new DocumentError(`This document's text is ${full.length} characters long.`);
  const budget = new TextBudget(LIMITS.answerChars);
  const kept = budget.addCut(full.slice(offset));
  const end = offset + kept;
  const truncated = end < full.length;
  const from = (n: number) => n.toLocaleString('en-US');
  return {
    meta: {
      format: 'docx',
      characters: full.length,
      shown: full.length === 0 ? 'nothing' : offset === 0 && !truncated ? 'the whole text' : `characters ${from(offset)} to ${from(end)}`,
      truncated,
      ...(truncated
        ? { note: `Cut at ${from(LIMITS.answerChars)} characters. Read on with offset ${end}.` }
        : full.length === 0
          ? { note: 'This document has no text.' }
          : {}),
    },
    text: budget.text(),
  };
}

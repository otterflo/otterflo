// .xlsx files: the workbook's sheets in order, each sheet's cells by address, with shared
// strings, booleans, errors and dates (by their number formats) read as Excel shows them
// (contracts/documents.md, "read_document"). Framework-free.
import { TextBudget } from './blocks.js';
import { DocumentError, LIMITS } from './formats.js';
import type { ReadAnswer, ReadMode, ReadOptions } from './read-types.js';
import { parseCellRef, parseRowRange, pickSheet, renderSheet, RowWindow, rowText, SheetGrid } from './sheets.js';
import { attr, readRels, walkXml } from './xml.js';
import { OfficeZip, relsPathOf, resolveTarget } from './zip.js';

const WORKBOOK = 'xl/workbook.xml';

/** Built-in number formats that show dates or times. */
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** Whether a number format's code shows a date or time: d, m, y, h or s outside quotes and brackets. */
export function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  return /[dmyhs]/i.test(bare) && !/^general$/i.test(bare.trim());
}

/** The cell styles (`s`) whose number format is a date. */
export function readDateStyles(xml: string | null): Set<number> {
  const dates = new Set<number>();
  if (!xml) return dates;
  const custom = new Map<number, string>();
  let inCellXfs = false;
  let index = 0;
  walkXml(xml, {
    open(name, attrs) {
      if (name === 'numFmt') custom.set(Number(attrs.numFmtId), attrs.formatCode ?? '');
      else if (name === 'cellXfs') inCellXfs = true;
      else if (name === 'xf' && inCellXfs) {
        const id = Number(attrs.numFmtId ?? 0);
        if (DATE_FORMATS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!))) dates.add(index);
        index++;
      }
    },
    close(name) {
      if (name === 'cellXfs') inCellXfs = false;
    },
  });
  return dates;
}

/** The shared strings, each the text of its runs (phonetic guides left out). */
export function readSharedStrings(xml: string | null): string[] {
  const strings: string[] = [];
  if (!xml) return strings;
  let current: string | null = null;
  let inText = false;
  let skip = 0;
  walkXml(xml, {
    open(name) {
      if (name === 'rPh') skip++;
      else if (name === 'si') current = '';
      else if (name === 't') inText = true;
    },
    text(value) {
      if (current !== null && inText && !skip) current += value;
    },
    close(name) {
      if (name === 'rPh') skip--;
      else if (name === 't') inText = false;
      else if (name === 'si') {
        strings.push(current ?? '');
        current = null;
      }
    },
  });
  return strings;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** An Excel date serial as ISO text: "2026-11-27", with the time when it has one, or the time alone. */
export function serialToText(serial: number, date1904: boolean): string {
  if (!Number.isFinite(serial)) return String(serial);
  const days = Math.floor(serial);
  const seconds = Math.round((serial - days) * 86_400);
  const time = `${pad(Math.floor(seconds / 3600) % 24)}:${pad(Math.floor(seconds / 60) % 60)}${seconds % 60 ? `:${pad(seconds % 60)}` : ''}`;
  if (days === 0 && !date1904) return time;
  // Day 0 is 1899-12-30, counting Excel's 1900 leap day (serials before March 1900 come out a day early).
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const date = new Date(base + days * 86_400_000);
  if (Number.isNaN(date.getTime())) return String(serial);
  const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  return seconds ? `${day} ${time}` : day;
}

/** A number as Excel stores it, without float noise: 0.30000000000000004 → 0.3. */
export function numberText(value: string): string {
  const number = Number(value);
  if (!Number.isFinite(number) || value.trim() === '') return value;
  return String(Number(number.toPrecision(15)));
}

interface WorkbookSheet {
  name: string;
  part: string | null;
  hidden: boolean;
}

function readWorkbook(zip: OfficeZip): { sheets: WorkbookSheet[]; date1904: boolean } {
  const xml = zip.textOf(WORKBOOK);
  if (xml === null) throw new DocumentError("This isn't an .xlsx file: it has no xl/workbook.xml.");
  const rels = readRels(zip.textOf(relsPathOf(WORKBOOK)));
  const sheets: WorkbookSheet[] = [];
  let date1904 = false;
  walkXml(xml, {
    open(name, attrs) {
      if (name === 'workbookPr') date1904 = attrs.date1904 === '1' || attrs.date1904 === 'true';
      if (name !== 'sheet') return;
      const rel = rels.get(attr(attrs, 'r:id') ?? '');
      // Chart sheets and dialog sheets have no cells.
      const part = rel && !rel.external && /\/worksheet$/.test(rel.type) ? resolveTarget(WORKBOOK, rel.target) : null;
      sheets.push({ name: attrs.name ?? `Sheet${sheets.length + 1}`, part, hidden: attrs.state === 'hidden' || attrs.state === 'veryHidden' });
    },
  });
  if (sheets.length > 1000) throw new DocumentError('This workbook has more than 1,000 sheets, so it isn\'t read.');
  return { sheets, date1904 };
}

interface CellContext {
  strings: () => string[];
  dates: Set<number>;
  date1904: boolean;
}

/** Reads one sheet's cells into `grid`, keeping the rows `window` keeps (all, with `onRow` for search). */
export function readSheetCells(xml: string, grid: SheetGrid, context: CellContext, window: RowWindow | null, onRow?: (row: number, cells: Map<number, string>) => boolean): void {
  let row = 0;
  let column = 0;
  let cell: { type: string; style: number; value: string; formula: string; inline: string } | null = null;
  let field: 'v' | 'f' | 't' | null = null;
  let inInline = false;
  let skip = 0;
  let rowCells: Map<number, string> | null = null;
  let stopped = false;

  try {
    walkXml(xml, {
      open(name, attrs) {
        if (stopped) return;
        if (name === 'rPh') skip++;
        else if (name === 'row') {
          const r = Number(attrs.r);
          row = Number.isInteger(r) && r > 0 ? r : row + 1;
          column = 0;
          rowCells = onRow ? new Map() : null;
        } else if (name === 'c') {
          const ref = attrs.r ? parseCellRef(attrs.r) : null;
          if (ref) {
            row = ref.row;
            column = ref.column;
          } else column++;
          cell = { type: attrs.t ?? 'n', style: Number(attrs.s ?? 0), value: '', formula: '', inline: '' };
        } else if (cell && (name === 'v' || name === 'f')) field = name;
        else if (cell && name === 'is') inInline = true;
        else if (cell && inInline && name === 't') field = 't';
      },
      text(value) {
        if (!cell || !field || skip) return;
        if (field === 'v') cell.value += value;
        else if (field === 'f') cell.formula += value;
        else cell.inline += value;
      },
      close(name) {
        if (stopped) return;
        if (name === 'rPh') skip--;
        else if (name === 'v' || name === 'f' || name === 't') field = null;
        else if (name === 'is') inInline = false;
        else if (name === 'c' && cell) {
          const value = cellValue(cell, context);
          if (value) {
            grid.note(row, column, value, window ? window.keeps(row) : false);
            rowCells?.set(column, value);
          }
          cell = null;
        } else if (name === 'row' && onRow && rowCells?.size) {
          if (!onRow(row, rowCells)) {
            stopped = true;
            throw STOP;
          }
        }
      },
    });
  } catch (error) {
    if (error !== STOP) throw error;
  }
}

const STOP = Symbol('stop');

function cellValue(cell: { type: string; style: number; value: string; formula: string; inline: string }, context: CellContext): string {
  switch (cell.type) {
    case 's': {
      const index = Number(cell.value);
      return Number.isInteger(index) ? (context.strings()[index] ?? '') : '';
    }
    case 'inlineStr':
      return cell.inline;
    case 'str':
      return cell.value || (cell.formula ? `=${cell.formula}` : '');
    case 'b':
      return cell.value === '1' || cell.value === 'true' ? 'TRUE' : cell.value ? 'FALSE' : '';
    case 'e':
      return cell.value;
    case 'd':
      return cell.value.replace(/T00:00:00(\.0+)?Z?$/, '').replace('T', ' ').replace(/Z$/, '');
    default:
      if (!cell.value) return cell.formula ? `=${cell.formula}` : '';
      return context.dates.has(cell.style) ? serialToText(Number(cell.value), context.date1904) : numberText(cell.value);
  }
}

/** The `<dimension ref="A1:F24">` near a sheet part's start, for sheets that aren't read. */
function dimensionOf(zip: OfficeZip, part: string | null, name: string, hidden: boolean): SheetGrid {
  const grid = new SheetGrid(name, hidden);
  if (!part) return grid;
  const xml = zip.textOf(part);
  const match = xml ? /<(?:\w+:)?dimension\b[^>]*\bref="([^"]+)"/.exec(xml.slice(0, 4096)) : null;
  const [start, end] = (match?.[1] ?? '').split(':');
  const from = start ? parseCellRef(start) : null;
  const to = end ? parseCellRef(end) : from;
  if (from && to && !(match?.[1] === 'A1')) {
    grid.minRow = from.row;
    grid.minColumn = from.column;
    grid.maxRow = to.row;
    grid.maxColumn = to.column;
  }
  return grid;
}

export function readXlsx(bytes: Uint8Array, options: ReadOptions, mode: ReadMode): ReadAnswer {
  if (options.pages !== undefined) throw new DocumentError('pages is for PDFs and decks. Use sheet and rows to pick cells.');
  if (options.offset !== undefined) throw new DocumentError('offset is for .docx files. Use sheet and rows to pick cells.');
  const zip = new OfficeZip(bytes);
  const { sheets, date1904 } = readWorkbook(zip);
  let strings: string[] | null = null;
  const context: CellContext = {
    strings: () => (strings ??= readSharedStrings(zip.textOf('xl/sharedStrings.xml'))),
    dates: readDateStyles(zip.textOf('xl/styles.xml')),
    date1904,
  };

  if (mode === 'index') {
    const budget = new TextBudget(LIMITS.indexChars);
    for (const sheet of sheets) {
      const xml = sheet.part ? zip.textOf(sheet.part) : null;
      if (!budget.add(sheet.name)) break;
      if (!xml) continue;
      let full = false;
      readSheetCells(xml, new SheetGrid(sheet.name), context, null, (_row, cells) => {
        const text = rowText(cells);
        if (budget.add(text)) return true;
        budget.addCut(text);
        full = true;
        return false;
      });
      if (full) break;
    }
    return { meta: { format: 'xlsx', shown: 'cells', truncated: budget.cut }, text: budget.text() };
  }

  const asked = options.rows !== undefined ? parseRowRange(options.rows) : null;
  const picked = options.sheet !== undefined ? pickSheet(sheets, options.sheet) : null;
  const budget = new TextBudget(LIMITS.answerChars);
  const grids: SheetGrid[] = [];
  const shown: string[] = [];
  let next: string | null = null;
  for (const [index, sheet] of sheets.entries()) {
    const wanted = picked === null || picked === index;
    if (!wanted || next !== null) {
      grids.push(dimensionOf(zip, sheet.part, sheet.name, sheet.hidden));
      continue;
    }
    const grid = new SheetGrid(sheet.name, sheet.hidden);
    grids.push(grid);
    const xml = sheet.part ? zip.textOf(sheet.part) : null;
    const window = new RowWindow(asked);
    if (xml) readSheetCells(xml, grid, context, window);
    if (grid.empty) {
      if (picked !== null || !budget.empty || sheets.length === 1) shown.push(`${sheet.name} (empty)`);
      continue;
    }
    const from = Math.max(window.first ?? grid.minRow, grid.minRow);
    const to = Math.min(window.last, grid.maxRow);
    if (from > grid.maxRow) {
      shown.push(`${sheet.name} (no cells in rows ${options.rows})`);
      continue;
    }
    const last = renderSheet(grid, from, to, budget);
    if (last === null) {
      next = `sheet "${sheet.name}"${from > grid.minRow ? ` and rows "${from}-${asked?.to ?? grid.maxRow}"` : ''}`;
      continue;
    }
    const end = asked?.to != null ? Math.min(asked.to, grid.maxRow) : grid.maxRow;
    const whole = from <= grid.minRow && last >= grid.maxRow;
    shown.push(whole ? `${sheet.name} ${grid.range}` : `${sheet.name} rows ${from}-${last}`);
    if (last < end) next = `sheet "${sheet.name}" and rows "${last + 1}-${end}"`;
  }
  const notes: string[] = [];
  if (next) notes.push(`${budget.cut ? `Cut at ${LIMITS.answerChars.toLocaleString('en-US')} characters` : `At most ${LIMITS.rowsPerAnswer.toLocaleString('en-US')} rows at a time`}. Read on with ${next}.`);
  if (grids.some((grid) => grid.maxColumn - grid.minColumn + 1 > LIMITS.columnsPerAnswer)) {
    notes.push(`Only the first ${LIMITS.columnsPerAnswer} columns of a sheet are shown.`);
  }
  if (grids.every((grid) => grid.empty)) notes.push('This workbook has no cells with values.');
  return {
    meta: {
      format: 'xlsx',
      sheets: grids.map((grid) => grid.info()),
      shown: shown.length ? shown.join(', ') : 'nothing',
      truncated: next !== null,
      ...(notes.length ? { note: notes.join(' ') } : {}),
    },
    text: budget.text(),
  };
}

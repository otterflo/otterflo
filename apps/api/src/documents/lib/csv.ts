// CSV: parsing (RFC 4180: quoted fields, doubled quotes, line breaks inside quotes) and reading a
// CSV file as one sheet named after the file (contracts/documents.md). Framework-free.
import { TextBudget } from './blocks.js';
import { DocumentError, LIMITS } from './formats.js';
import type { ReadAnswer, ReadMode, ReadOptions } from './read-types.js';
import { parseRowRange, renderSheet, RowWindow, SheetGrid } from './sheets.js';

/** The separator: a comma, unless the first line has none and has semicolons or tabs. */
export function separatorOf(text: string): string {
  const firstLine = text.slice(0, Math.max(0, text.indexOf('\n')) || text.length);
  if (firstLine.includes(',')) return ',';
  if (firstLine.includes(';')) return ';';
  if (firstLine.includes('\t')) return '\t';
  return ',';
}

/** Calls `onRow` for each record, numbered from 1, until it answers false. */
export function parseCsv(text: string, onRow: (cells: string[], row: number) => boolean | void, separator = separatorOf(text)): void {
  let cells: string[] = [];
  let field = '';
  let quoted = false;
  let row = 1;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const endField = () => {
    cells.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    const keepGoing = onRow(cells, row++) !== false;
    cells = [];
    return keepGoing;
  };
  for (; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"' && field === '') quoted = true;
    else if (char === separator) endField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      if (!endRow()) return;
    } else field += char;
  }
  if (field !== '' || cells.length) endRow();
}

export function readCsv(bytes: Uint8Array, name: string, options: ReadOptions, mode: ReadMode): ReadAnswer {
  if (options.pages !== undefined || options.offset !== undefined) throw new DocumentError('Use rows to pick the rows of a CSV file.');
  if (options.sheet !== undefined) throw new DocumentError('A CSV file has one sheet: leave out sheet.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('latin1').decode(bytes);
  }
  const sheetName = name.replace(/\.csv$/i, '') || 'Sheet1';

  if (mode === 'index') {
    const budget = new TextBudget(LIMITS.indexChars);
    parseCsv(text, (cells) => {
      const line = cells.filter(Boolean).join(' ');
      if (!line || budget.add(line)) return true;
      budget.addCut(line);
      return false;
    });
    return { meta: { format: 'csv', shown: 'cells', truncated: budget.cut }, text: budget.text() };
  }

  const asked = options.rows !== undefined ? parseRowRange(options.rows) : null;
  const window = new RowWindow(asked);
  const grid = new SheetGrid(sheetName);
  parseCsv(text, (cells, row) => {
    cells.forEach((value, index) => grid.note(row, index + 1, value.trim() === '' ? '' : value, value ? window.keeps(row) : false));
  });
  const budget = new TextBudget(LIMITS.answerChars);
  const sheets = [grid.info()];
  if (grid.empty) return { meta: { format: 'csv', sheets, shown: 'nothing', truncated: false, note: 'This file has no cells with values.' }, text: '' };
  const from = Math.max(window.first ?? grid.minRow, grid.minRow);
  const end = asked?.to != null ? Math.min(asked.to, grid.maxRow) : grid.maxRow;
  if (from > grid.maxRow) return { meta: { format: 'csv', sheets, shown: 'nothing', truncated: false, note: `This file has ${grid.maxRow} rows.` }, text: '' };
  const last = renderSheet(grid, from, Math.min(window.last, grid.maxRow), budget) ?? from - 1;
  const truncated = last < end;
  return {
    meta: {
      format: 'csv',
      sheets,
      shown: last >= from ? `rows ${from}-${last}` : 'nothing',
      truncated,
      ...(truncated
        ? {
            note: `${budget.cut ? `Cut at ${LIMITS.answerChars.toLocaleString('en-US')} characters` : `At most ${LIMITS.rowsPerAnswer.toLocaleString('en-US')} rows at a time`}. Read on with rows "${last + 1}-${end}".`,
          }
        : {}),
    },
    text: budget.text(),
  };
}

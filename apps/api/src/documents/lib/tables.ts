// CSV and JSON tables as the sheets of a workbook to write (contracts/documents.md,
// "convert_document"). Framework-free.
import { parseCsv } from './csv.js';
import { DocumentError, LIMITS } from './formats.js';

/** A cell to write: text, a number, a boolean, a date (YYYY-MM-DD) or nothing. */
export type CellValue = string | number | boolean | null | { date: string };

export interface SheetTable {
  name: string;
  rows: CellValue[][];
  /** The first row is a header: bold and frozen. */
  header: boolean;
}

const NUMBER = /^-?(\d+(\.\d+)?|\.\d+)([eE][-+]?\d+)?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A CSV cell: a plain number becomes a number; everything else stays text. */
function csvCell(value: string): CellValue {
  if (value === '') return null;
  // "007" stays text, as an ID would.
  if (NUMBER.test(value) && !/^-?0\d/.test(value) && Number.isFinite(Number(value))) return Number(value);
  return value;
}

function isDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function jsonCell(value: unknown): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return isDate(value) ? { date: value } : value;
  return JSON.stringify(value);
}

function countCells(sheets: readonly SheetTable[]): void {
  if (sheets.length > LIMITS.sheets) throw new DocumentError(`At most ${LIMITS.sheets} sheets.`);
  const cells = sheets.reduce((sum, sheet) => sum + sheet.rows.reduce((n, row) => n + row.length, 0), 0);
  if (cells > LIMITS.cells) throw new DocumentError(`At most ${LIMITS.cells.toLocaleString('en-US')} cells: this table has ${cells.toLocaleString('en-US')}.`);
}

export function csvSheets(text: string, name: string): SheetTable[] {
  const rows: CellValue[][] = [];
  let cells = 0;
  parseCsv(text, (values) => {
    cells += values.length;
    if (cells > LIMITS.cells) throw new DocumentError(`At most ${LIMITS.cells.toLocaleString('en-US')} cells.`);
    rows.push(values.map(csvCell));
  });
  const sheets = [{ name, rows, header: false }];
  countCells(sheets);
  return sheets;
}

function rowsOf(value: unknown, where: string): { rows: CellValue[][]; header: boolean } {
  if (!Array.isArray(value)) throw new DocumentError(`${where} must be an array of rows: objects, or arrays of values.`);
  if (value.length === 0) return { rows: [], header: false };
  if (value.every((row) => Array.isArray(row))) return { rows: (value as unknown[][]).map((row) => row.map(jsonCell)), header: false };
  if (value.every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))) {
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const row of value as Array<Record<string, unknown>>) {
      for (const key of Object.keys(row)) {
        if (!seen.has(key)) {
          seen.add(key);
          keys.push(key);
        }
        if (keys.length > 1000) throw new DocumentError('At most 1,000 columns.');
      }
    }
    return { rows: [keys, ...(value as Array<Record<string, unknown>>).map((row) => keys.map((key) => jsonCell(row[key])))], header: true };
  }
  throw new DocumentError(`${where} mixes objects and arrays: use one kind of row.`);
}

export function jsonSheets(text: string, name: string): SheetTable[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new DocumentError(`The JSON can't be read: ${error instanceof Error ? error.message.slice(0, 200) : 'invalid JSON'}.`);
  }
  let sheets: SheetTable[];
  if (Array.isArray(value)) sheets = [{ name, ...rowsOf(value, 'The JSON') }];
  else if (value && typeof value === 'object' && Array.isArray((value as { sheets?: unknown }).sheets)) {
    sheets = ((value as { sheets: unknown[] }).sheets).map((sheet, index) => {
      if (!sheet || typeof sheet !== 'object') throw new DocumentError(`sheets[${index}] must be { "name", "rows" }.`);
      const { name: sheetName, rows } = sheet as { name?: unknown; rows?: unknown };
      return { name: typeof sheetName === 'string' && sheetName.trim() ? sheetName : `Sheet${index + 1}`, ...rowsOf(rows, `sheets[${index}].rows`) };
    });
  } else {
    throw new DocumentError('A JSON table is an array of objects, an array of arrays, or { "sheets": [{ "name", "rows" }] }.');
  }
  if (!sheets.length) throw new DocumentError('The JSON has no sheets.');
  countCells(sheets);
  return sheets;
}

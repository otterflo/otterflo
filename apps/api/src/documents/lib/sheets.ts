// Spreadsheet cells as read_document shows them: a Markdown table per sheet whose header row is
// the column letters and whose first column is the row number, so every cell has its address
// (contracts/documents.md, "read_document"). Shared by .xlsx and .csv. Framework-free.
import { markdownCell, TextBudget } from './blocks.js';
import { DocumentError, LIMITS } from './formats.js';
import type { SheetInfo } from './read-types.js';

/** 1 → "A", 27 → "AA". */
export function columnName(column: number): string {
  let name = '';
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** "B12" → { column: 2, row: 12 }; null for anything else. */
export function parseCellRef(ref: string): { column: number; row: number } | null {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref);
  if (!match) return null;
  let column = 0;
  for (const char of match[1]!.toUpperCase()) column = column * 26 + (char.charCodeAt(0) - 64);
  return { column, row: Number(match[2]) };
}

/** The rows asked for: "200", "1-200" or "501-" (to the end). */
export function parseRowRange(input: string): { from: number; to: number | null } {
  const match = /^\s*(\d{1,7})\s*(?:([-–])\s*(\d{1,7})?\s*)?$/.exec(input);
  const from = match ? Number(match[1]) : 0;
  const to = match?.[3] !== undefined ? Number(match[3]) : match?.[2] ? null : from;
  if (!match || from < 1 || (to !== null && to < from)) throw new DocumentError('rows must be a row or a range of rows, such as "1-200" or "501-".');
  return { from, to };
}

/** A sheet's cells, as read: the used range of the whole sheet, and the values of the rows kept. */
export class SheetGrid {
  minRow = 0;
  maxRow = 0;
  minColumn = 0;
  maxColumn = 0;
  /** Row → column → value, for the rows kept only. */
  readonly rows = new Map<number, Map<number, string>>();

  readonly name: string;
  readonly hidden: boolean;

  constructor(name: string, hidden = false) {
    this.name = name;
    this.hidden = hidden;
  }

  /** Notes a cell with a value; keeps it when `keep` says so. */
  note(row: number, column: number, value: string, keep: boolean): void {
    if (!value) return;
    if (!this.minRow || row < this.minRow) this.minRow = row;
    if (row > this.maxRow) this.maxRow = row;
    if (!this.minColumn || column < this.minColumn) this.minColumn = column;
    if (column > this.maxColumn) this.maxColumn = column;
    if (!keep) return;
    let cells = this.rows.get(row);
    if (!cells) this.rows.set(row, (cells = new Map()));
    cells.set(column, value);
  }

  get empty(): boolean {
    return this.minRow === 0;
  }

  get range(): string | null {
    return this.empty ? null : `${columnName(this.minColumn)}${this.minRow}:${columnName(this.maxColumn)}${this.maxRow}`;
  }

  info(): SheetInfo {
    return {
      name: this.name,
      range: this.range,
      rows: this.empty ? 0 : this.maxRow - this.minRow + 1,
      columns: this.empty ? 0 : this.maxColumn - this.minColumn + 1,
      ...(this.hidden ? { hidden: true } : {}),
    };
  }
}

/** Which rows of a sheet a read keeps, from the `rows` asked for (or the first used row on). */
export class RowWindow {
  private start: number | null;
  private readonly asked: { from: number; to: number | null } | null;
  private readonly cap: number;

  constructor(asked: { from: number; to: number | null } | null, cap: number = LIMITS.rowsPerAnswer) {
    this.asked = asked;
    this.cap = cap;
    this.start = asked?.from ?? null;
  }

  /** Whether row `row` (with a value) is kept. The first one seen starts the window when none was asked. */
  keeps(row: number): boolean {
    if (this.start === null) this.start = row;
    return row >= this.start && row <= this.last;
  }

  get first(): number | null {
    return this.start;
  }

  /** The last row the window holds. */
  get last(): number {
    if (this.start === null) return 0;
    const capped = this.start + this.cap - 1;
    return this.asked?.to != null ? Math.min(this.asked.to, capped) : capped;
  }
}

/**
 * A sheet's rows `from` to `to` as a Markdown table under its heading, within the budget.
 * Answers the last row shown, or null when not even the heading and a row fit.
 */
export function renderSheet(grid: SheetGrid, from: number, to: number, budget: TextBudget): number | null {
  const lastColumn = Math.min(grid.maxColumn, grid.minColumn + LIMITS.columnsPerAnswer - 1);
  const columns: number[] = [];
  for (let c = grid.minColumn; c <= lastColumn; c++) columns.push(c);
  const lines = [
    `## Sheet: ${grid.name} (${grid.range})`,
    '',
    `|   | ${columns.map(columnName).join(' | ')} |`,
    `|---|${columns.map(() => '---').join('|')}|`,
  ];
  const room = budget.limit - budget.length - (budget.empty ? 0 : 2);
  let length = lines.reduce((sum, line) => sum + line.length + 1, 0);
  let last: number | null = null;
  for (let row = from; row <= to; row++) {
    const cells = grid.rows.get(row);
    const line = `| ${row} | ${columns.map((c) => markdownCell(cells?.get(c) ?? '')).join(' | ')} |`;
    if (length + line.length + 1 > room) break;
    lines.push(line);
    length += line.length + 1;
    last = row;
  }
  if (last === null) {
    budget.cut = true;
    return null;
  }
  budget.add(lines.join('\n'));
  return last;
}

/** Plain text of a row's values for search, joined by spaces. */
export function rowText(cells: Map<number, string>): string {
  return [...cells.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, value]) => value)
    .join(' ');
}

/** Picks a sheet by name (any case) or number from 1. */
export function pickSheet<T extends { name: string }>(sheets: readonly T[], wanted: string): number {
  const trimmed = wanted.trim();
  const byName = sheets.findIndex((sheet) => sheet.name.toLowerCase() === trimmed.toLowerCase());
  if (byName >= 0) return byName;
  if (/^\d{1,4}$/.test(trimmed) && Number(trimmed) >= 1 && Number(trimmed) <= sheets.length) return Number(trimmed) - 1;
  throw new DocumentError(`There is no sheet "${trimmed.slice(0, 100)}". The sheets are: ${sheets.map((sheet) => `"${sheet.name}"`).join(', ')}.`);
}

/*
 * The table's geometry (W67): column letters on a 22px band, 28px rows with 32px row numbers.
 * Both bands stick while the rows scroll, and only the rows in view are drawn, so a file with
 * 50,000 rows scrolls as smoothly as one with 30.
 *
 * In the scrolled content, row r (the header row is 0) starts at `rowTop(r)`.
 */

export const LETTERS_HEIGHT = 22;
export const ROW_HEIGHT = 28;
export const ROW_NUMBER_WIDTH = 32;
/** The "+" cell after the last column, on the header row. */
export const ADD_COLUMN_WIDTH = 36;

export function rowTop(row: number): number {
  return LETTERS_HEIGHT + row * ROW_HEIGHT;
}

/**
 * The rows under the sticky header to draw (inclusive), with `overscan` more on each side.
 * `first > last` when there are none.
 */
export function visibleRows(
  scrollTop: number,
  viewportHeight: number,
  rowCount: number,
  overscan = 8,
): { first: number; last: number } {
  const first = Math.max(1, Math.floor(scrollTop / ROW_HEIGHT) - overscan);
  const last = Math.min(rowCount - 1, Math.ceil((scrollTop + viewportHeight - LETTERS_HEIGHT) / ROW_HEIGHT) + overscan);
  return { first, last };
}

/** How many rows Page Up and Down move: a screenful, less one. */
export function pageRows(viewportHeight: number): number {
  return Math.max(1, Math.floor((viewportHeight - LETTERS_HEIGHT - ROW_HEIGHT) / ROW_HEIGHT) - 1);
}

/** The scroll position that shows a row clear of the sticky bands, or null when it shows already. */
export function scrollTopFor(row: number, scrollTop: number, viewportHeight: number): number | null {
  if (row <= 0) return null;
  const top = rowTop(row);
  if (top < scrollTop + LETTERS_HEIGHT + ROW_HEIGHT) return Math.max(0, top - LETTERS_HEIGHT - ROW_HEIGHT);
  if (top + ROW_HEIGHT > scrollTop + viewportHeight) return top + ROW_HEIGHT - viewportHeight;
  return null;
}

/** Each column's left edge in the content, after the row numbers. */
export function columnLefts(widths: readonly number[]): number[] {
  const lefts: number[] = [];
  let left = ROW_NUMBER_WIDTH;
  for (const width of widths) {
    lefts.push(left);
    left += width;
  }
  return lefts;
}

/** The scroll position that shows a column clear of the sticky row numbers, or null when it shows already. */
export function scrollLeftFor(
  column: number,
  widths: readonly number[],
  scrollLeft: number,
  viewportWidth: number,
): number | null {
  const left = columnLefts(widths)[column];
  const width = widths[column];
  if (left === undefined || width === undefined) return null;
  if (left < scrollLeft + ROW_NUMBER_WIDTH) return Math.max(0, left - ROW_NUMBER_WIDTH);
  if (left + width > scrollLeft + viewportWidth) return Math.min(left - ROW_NUMBER_WIDTH, left + width - viewportWidth);
  return null;
}

const NUMERIC = /^[-+]?(\d[\d,]*\.?\d*|\.\d+)(%|e[-+]?\d+)?$/i;

/** Columns whose sampled cells under the header are all numbers: they align right, header too. */
export function numericColumns(row: (index: number) => readonly string[] | undefined, rowCount: number, columns: number): Set<number> {
  const numeric = new Set<number>();
  for (let column = 0; column < columns; column++) {
    let numbers = 0;
    let other = false;
    for (let index = 1; index < Math.min(rowCount, 201) && !other; index++) {
      const text = (row(index)?.[column] ?? "").trim();
      if (text === "") continue;
      if (NUMERIC.test(text)) numbers++;
      else other = true;
    }
    if (numbers > 0 && !other) numeric.add(column);
  }
  return numeric;
}

/** Wide enough for the longest of the first 200 cells: about 8.6px a character at 14px (capitals and digits run wide), 9.2px in the bold header row, plus padding. */
export function columnWidth(
  row: (index: number) => readonly string[] | undefined,
  rowCount: number,
  column: number,
  marked: boolean,
): number {
  let width = 0;
  for (let index = 0; index < Math.min(rowCount, 200); index++) {
    const text = row(index)?.[column] ?? "";
    // A cell shows its first line.
    const newline = text.search(/[\r\n]/);
    const length = newline === -1 ? text.length : newline;
    width = Math.max(width, length * (index === 0 ? 9.2 : 8.6));
  }
  // The changed column's header also holds the agent's 16px face.
  return Math.round(Math.min(280, Math.max(60, width + 28 + (marked ? 22 : 0))));
}

import { formatField, scanDelimited } from "../../delimited";

/*
 * Copying and pasting cells (W68b). The clipboard holds tab-separated text, as Excel and Google
 * Sheets write it: a cell with a tab, a line break or a quote goes in quotes.
 */

/** Cells as the tab-separated text Excel and Google Sheets paste. */
export function formatClipboard(cells: readonly (readonly string[])[]): string {
  return cells.map((row) => row.map((cell) => formatField(cell, "\t")).join("\t")).join("\n");
}

/**
 * Pasted text as a block of cells:
 * - with tabs: tab-separated, as Excel and Google Sheets copy (quoted cells may hold line breaks);
 * - lines that all split into the same number (two or more) of comma-separated cells: CSV;
 * - anything else: one cell per line, the text as it is.
 * A final line break doesn't add an empty row.
 */
export function parseClipboard(text: string): string[][] {
  if (text === "") return [];
  const body = text.replace(/\r?\n$|\r$/, "");
  if (body.includes("\t")) return padded(scanDelimited(body, "\t").map((row) => row.cells));
  const lines = body.split(/\r\n|\n|\r/);
  if (lines.length > 1 && body.includes(",")) {
    const rows = scanDelimited(body, ",").map((row) => row.cells);
    const columns = rows[0]?.length ?? 0;
    if (columns >= 2 && rows.every((row) => row.length === columns)) return rows;
  }
  return lines.map((line) => [line]);
}

/** Every row as wide as the widest, so the block is a rectangle. */
function padded(rows: string[][]): string[][] {
  let columns = 0;
  for (const row of rows) columns = Math.max(columns, row.length);
  return rows.map((row) => (row.length < columns ? [...row, ...Array.from({ length: columns - row.length }, () => "")] : row));
}

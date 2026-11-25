/** One row of a CSV or TSV text, with where it sits in the text. */
export interface DelimitedRow {
  cells: string[];
  /** For each cell, whether it was written in quotes. */
  quoted: boolean[];
  /** The row's text is `text.slice(start, end)`: its cells, without the line break after them. */
  start: number;
  end: number;
  /** The line break after the row: "\r\n", "\n" or "\r", or "" for a last row without one. */
  ending: string;
}

/**
 * Reads CSV and TSV (RFC 4180) row by row, keeping where each row starts and ends, how each cell
 * was written and which line break follows it, so an editor can write back only what changed.
 * Quoted cells may hold the delimiter, quotes ("" for one) and line breaks. A byte order mark is
 * skipped, and a final line break doesn't make an empty row.
 */
export function scanDelimited(text: string, delimiter: "," | "\t" = ","): DelimitedRow[] {
  const rows: DelimitedRow[] = [];
  let cells: string[] = [];
  let quotedCells: boolean[] = [];
  let cell = "";
  let cellQuoted = false;
  let inQuotes = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let start = i;

  const endCell = () => {
    cells.push(cell);
    quotedCells.push(cellQuoted);
    cell = "";
    cellQuoted = false;
  };
  const endRow = (end: number, ending: string) => {
    endCell();
    rows.push({ cells, quoted: quotedCells, start, end, ending });
    cells = [];
    quotedCells = [];
  };

  for (; i < text.length; i++) {
    const char = text[i]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell === "") {
      inQuotes = true;
      cellQuoted = true;
    } else if (char === delimiter) endCell();
    else if (char === "\n") {
      endRow(i, "\n");
      start = i + 1;
    } else if (char === "\r") {
      const crlf = text[i + 1] === "\n";
      endRow(i, crlf ? "\r\n" : "\r");
      if (crlf) i++;
      start = i + 1;
    } else cell += char;
  }
  // The last row, unless the text ended with a line break.
  if (start < text.length) endRow(text.length, "");
  return rows;
}

/**
 * Reads CSV and TSV into rows of cells (RFC 4180): quoted cells may hold the delimiter, quotes
 * ("" for one) and line breaks. A byte order mark and a final line break are ignored.
 */
export function parseDelimited(text: string, delimiter: "," | "\t" = ","): string[][] {
  return scanDelimited(text, delimiter).map((row) => row.cells);
}

/** Writes rows back as CSV or TSV, quoting only cells that need it. */
export function formatDelimited(rows: readonly (readonly string[])[], delimiter: "," | "\t" = ","): string {
  return rows.map((row) => row.map((cell) => formatField(cell, delimiter)).join(delimiter)).join("\n");
}

/** One cell as CSV or TSV: in quotes when it must be (it holds the delimiter, a quote or a line break) or when `quote` asks. */
export function formatField(value: string, delimiter: "," | "\t", quote = false): string {
  const needsQuotes = value.includes(delimiter) || value.includes('"') || value.includes("\n") || value.includes("\r");
  return needsQuotes || quote ? `"${value.replace(/"/g, '""')}"` : value;
}

/** "A", "B", … "Z", "AA", "AB"… for column headers. */
export function columnLetter(index: number): string {
  let label = "";
  let n = index + 1;
  while (n > 0) {
    const remainder = (n - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

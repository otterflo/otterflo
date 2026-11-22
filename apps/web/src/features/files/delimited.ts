/**
 * Reads CSV and TSV into rows of cells (RFC 4180): quoted cells may hold the delimiter, quotes
 * ("" for one) and line breaks. A byte order mark and a final line break are ignored.
 */
export function parseDelimited(text: string, delimiter: "," | "\t" = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const endCell = () => {
    row.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };

  for (; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell === "") quoted = true;
    else if (char === delimiter) endCell();
    else if (char === "\n") endRow();
    else if (char === "\r") {
      endRow();
      if (text[i + 1] === "\n") i++;
    } else cell += char;
  }
  // The last row, unless the text ended with a line break.
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

/** Writes rows back as CSV or TSV, quoting only cells that need it. */
export function formatDelimited(rows: readonly (readonly string[])[], delimiter: "," | "\t" = ","): string {
  const needsQuotes = (cell: string) => cell.includes(delimiter) || cell.includes('"') || /[\r\n]/.test(cell);
  return rows
    .map((row) => row.map((cell) => (needsQuotes(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(delimiter))
    .join("\n");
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

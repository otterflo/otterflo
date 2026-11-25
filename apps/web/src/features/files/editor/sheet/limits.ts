import { MAX_TABLE_BYTES, MAX_TABLE_ROWS } from "../../file-kinds";

/*
 * Too big to edit (W69b): a table over 50,000 rows or 10 MB opens read-only, with "Open as text".
 */

export interface TableLimits {
  rows: number;
  bytes: number;
  tooManyRows: boolean;
  tooManyBytes: boolean;
}

export function tableLimits(text: string, delimiter: "," | "\t"): TableLimits {
  const rows = countRows(text, delimiter);
  const bytes = utf8Length(text);
  return { rows, bytes, tooManyRows: rows > MAX_TABLE_ROWS, tooManyBytes: bytes > MAX_TABLE_BYTES };
}

export function isTooBig(limits: TableLimits): boolean {
  return limits.tooManyRows || limits.tooManyBytes;
}

/** The number of rows `scanDelimited` finds, without building them: quoted line breaks don't count. */
export function countRows(text: string, delimiter: "," | "\t"): number {
  const separator = delimiter.charCodeAt(0);
  let rows = 0;
  let inQuotes = false;
  let cellLength = 0;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let start = i;
  for (; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (inQuotes) {
      if (code === 34) {
        if (text.charCodeAt(i + 1) === 34) {
          cellLength++;
          i++;
        } else inQuotes = false;
      } else cellLength++;
      continue;
    }
    if (code === 34 && cellLength === 0) inQuotes = true;
    else if (code === separator) cellLength = 0;
    else if (code === 10 || code === 13) {
      rows++;
      if (code === 13 && text.charCodeAt(i + 1) === 10) i++;
      cellLength = 0;
      start = i + 1;
    } else cellLength++;
  }
  return start < text.length ? rows + 1 : rows;
}

/** The text's size in UTF-8, as stored. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      // A surrogate pair: one 4-byte character.
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/** "24 MB", "820 KB", "512 B". */
export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

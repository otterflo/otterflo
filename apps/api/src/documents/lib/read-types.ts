// What reading a document answers (contracts/documents.md, "read_document"). Framework-free.
import type { ReadFormat } from './formats.js';

export interface ReadOptions {
  /** PDFs and decks: "3", "2-5", "1,4-6". */
  pages?: string;
  /** Spreadsheets: a sheet's name (any case) or its number from 1. */
  sheet?: string;
  /** Spreadsheets and CSV: sheet rows, such as "1-200". */
  rows?: string;
  /** docx: start this many characters into the text. */
  offset?: number;
}

/** `read` answers Markdown for an agent; `index` answers plain text for search. */
export type ReadMode = 'read' | 'index';

export interface SheetInfo {
  name: string;
  /** The used range, such as "A1:F24"; null for an empty sheet. */
  range: string | null;
  rows: number;
  columns: number;
  hidden?: boolean;
}

export interface ReadMeta {
  format: ReadFormat;
  pages?: number;
  slides?: number;
  sheets?: SheetInfo[];
  /** docx: the characters of the whole text, which `offset` counts in. */
  characters?: number;
  /** What the text holds, in words. */
  shown: string;
  truncated: boolean;
  note?: string;
}

export interface ReadAnswer {
  meta: ReadMeta;
  text: string;
}

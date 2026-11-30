// Which documents the document tools read and make, their media types, and the limits that hold
// while parsing them (contracts/documents.md, "Formats", "Limits"). Framework-free.

/** What read_document reads. */
export const READ_FORMATS = ['pdf', 'docx', 'xlsx', 'pptx', 'csv'] as const;
export type ReadFormat = (typeof READ_FORMATS)[number];

/** What convert_document makes. */
export const OUTPUT_FORMATS = ['docx', 'pdf', 'xlsx', 'pptx'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

/** What convert_document reads its source as, by the source's extension. */
export type SourceKind = 'markdown' | 'html' | 'text' | 'csv' | 'json';

/** The formats search reads the text of (CSV is indexed as text already). */
export const INDEXED_FORMATS: ReadonlySet<ReadFormat> = new Set(['pdf', 'docx', 'xlsx', 'pptx']);

export const MEDIA_TYPES: Record<ReadFormat | OutputFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv; charset=utf-8',
};

const MIB = 1024 * 1024;

export const LIMITS = {
  /** A file read_document (or search) reads. */
  fileBytes: 25 * MIB,
  /** The text of one read_document answer, in characters. */
  answerChars: 100_000,
  /** The text search keeps of one file, in characters (the index keeps at most 1 MiB). */
  indexChars: 1024 * 1024,
  pdfPagesPerAnswer: 50,
  slidesPerAnswer: 100,
  rowsPerAnswer: 1_000,
  columnsPerAnswer: 100,
  /** One zip part, unpacked, as its header gives the size: never more is unpacked. */
  zipPartBytes: 64 * MIB,
  /** Every part unpacked for one file. */
  zipTotalBytes: 160 * MIB,
  zipEntries: 10_000,
  /** A part over 1 MiB that unpacks to more than this many times its packed size is a zip bomb. */
  zipRatio: 200,
  zipRatioFrom: 1 * MIB,
  /** One file or one conversion in a worker. */
  workerMs: 20_000,
  workerHeapMb: 512,
  /** Workers at once in one API instance. */
  workers: 2,
  /** How long a tool call waits for a worker. */
  queueWaitMs: 30_000,
  /** convert_document's source text. */
  sourceBytes: 5 * MIB,
  cells: 100_000,
  sheets: 50,
  slides: 200,
  pdfPages: 300,
  /** A file convert_document writes. */
  outputBytes: 50 * MIB,
} as const;

/** A problem with a document the agent should hear about: a tool error, never a crash. */
export class DocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentError';
  }
}

/** "Q4 budget.XLSX" → "xlsx". */
export function extensionOf(path: string): string {
  const name = path.split('/').filter(Boolean).at(-1) ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function readFormatOf(path: string): ReadFormat | null {
  const extension = extensionOf(path);
  return (READ_FORMATS as readonly string[]).includes(extension) ? (extension as ReadFormat) : null;
}

/** Why a file that looks like a document isn't read: an old binary format, or one with macros. Null for others. */
export function refusalFor(path: string): string | null {
  const extension = extensionOf(path);
  if (['doc', 'xls', 'ppt'].includes(extension)) {
    return `.${extension} is the old binary Office format, which read_document doesn't read. Save it as .${extension}x and try again.`;
  }
  if (['docm', 'xlsm', 'pptm', 'dotm', 'xltm', 'potm'].includes(extension)) {
    return `.${extension} files hold macros, so read_document doesn't read them. Save a copy without macros (.${extension.slice(0, 3)}x).`;
  }
  return null;
}

export function sourceKindOf(path: string): SourceKind | null {
  switch (extensionOf(path)) {
    case 'md':
    case 'markdown':
      return 'markdown';
    case 'html':
    case 'htm':
      return 'html';
    case 'txt':
    case 'text':
      return 'text';
    case 'csv':
      return 'csv';
    case 'json':
      return 'json';
    default:
      return null;
  }
}

/** The outputs each kind of source can become. */
export const CONVERSIONS: Record<SourceKind, readonly OutputFormat[]> = {
  markdown: ['docx', 'pdf', 'pptx'],
  html: ['docx', 'pdf'],
  text: ['docx', 'pdf'],
  csv: ['xlsx'],
  json: ['xlsx'],
};

/** ".docx", ".docx or .pdf", ".docx, .pdf or .pptx". */
export function formatList(formats: readonly string[]): string {
  const named = formats.map((format) => `.${format}`);
  return named.length > 1 ? `${named.slice(0, -1).join(', ')} or ${named.at(-1)}` : (named[0] ?? '');
}

/** Whether search reads a file's text as a document: by its name, and within the size limit. */
export function indexedDocumentFormat(file: { name?: string; path?: string; size?: number | null }): ReadFormat | null {
  const format = readFormatOf(file.path ?? file.name ?? '');
  if (!format || !INDEXED_FORMATS.has(format)) return null;
  return (file.size ?? 0) <= LIMITS.fileBytes ? format : null;
}

/** Whether the bytes are what the format says: a PDF header, or a zip for the Office formats. */
export function checkSignature(format: ReadFormat, bytes: Uint8Array): void {
  const head = Buffer.from(bytes.subarray(0, 8));
  if (format === 'csv') return;
  if (format === 'pdf') {
    // The header may follow up to 1 KiB of junk, which readers accept.
    if (!Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')) throw new DocumentError("This file isn't a PDF: it doesn't start with %PDF-.");
    return;
  }
  if (head.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) {
    throw new DocumentError(`This .${format} file is password-protected, or in an old binary format, so it can't be read.`);
  }
  if (!head.subarray(0, 2).equals(Buffer.from('PK'))) throw new DocumentError(`This file isn't a .${format} file: it isn't a zip archive.`);
}

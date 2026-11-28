// Reading a document by its format (contracts/documents.md, "read_document"), inside a worker
// thread (document-workers.service.ts). Framework-free.
import { readCsv } from './csv.js';
import { checkSignature, DocumentError, LIMITS, type ReadFormat } from './formats.js';
import { readDocx } from './read-docx.js';
import { readPdf } from './read-pdf.js';
import { readPptx } from './read-pptx.js';
import type { ReadAnswer, ReadMode, ReadOptions } from './read-types.js';
import { readXlsx } from './read-xlsx.js';

export async function extractDocument(format: ReadFormat, bytes: Uint8Array, name: string, options: ReadOptions, mode: ReadMode): Promise<ReadAnswer> {
  if (bytes.length > LIMITS.fileBytes) throw new DocumentError(`This file is larger than ${LIMITS.fileBytes / 1024 / 1024} MiB, so it isn't read.`);
  checkSignature(format, bytes);
  switch (format) {
    case 'pdf':
      return readPdf(bytes, options, mode);
    case 'docx':
      return readDocx(bytes, options, mode);
    case 'xlsx':
      return readXlsx(bytes, options, mode);
    case 'pptx':
      return readPptx(bytes, options, mode);
    case 'csv':
      return readCsv(bytes, name, options, mode);
  }
}

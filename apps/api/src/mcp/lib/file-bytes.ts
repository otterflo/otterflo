// Whole files as base64 through the file tools (contracts/agent-runs.md, "Files as base64"):
// write_file's `contentBase64` and read_file's `as: "base64"`, for binary files such as a PNG
// chart or an .xlsx an agent made in its sandbox. Plain TypeScript, no framework.
import { MEDIA_TYPES as DOCUMENT_TYPES } from '../../documents/lib/formats.js';
import { sniffImage } from './images.js';
import { mediaTypeFor, ToolError } from './paths.js';

const MIB = 1024 * 1024;

/** The most one file may be as base64, decoded: 25 MB. */
export const MAX_BASE64_BYTES = 25 * MIB;

/** The longest `contentBase64` the schema takes: the cap's base64, with room for line breaks. */
export const MAX_BASE64_CHARS = Math.ceil(MAX_BASE64_BYTES / 3) * 4 + 1024 * 1024;

/** "25 MB", "1.4 MB", "812 KB". */
export function sizeWords(bytes: number): string {
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(bytes >= 10 * MIB ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * The bytes `value` stands for: standard base64, with or without line breaks. Throws a ToolError
 * a person can read when it isn't base64 or is over MAX_BASE64_BYTES decoded.
 */
export function decodeBase64(value: string): Buffer {
  const compact = value.replace(/\s+/g, '');
  if (compact.length % 4 !== 0 || !BASE64.test(compact)) {
    throw new ToolError('contentBase64 is not valid base64: send the file as standard base64 (A–Z, a–z, 0–9, + and /, padded with =).');
  }
  // Checked before decoding, so an over-large file is never held twice.
  const decodedLength = (compact.length / 4) * 3 - (compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0);
  if (decodedLength > MAX_BASE64_BYTES) {
    throw new ToolError(`The file is ${sizeWords(decodedLength)}; write_file takes files up to ${sizeWords(MAX_BASE64_BYTES)}.`);
  }
  return Buffer.from(compact, 'base64');
}

/** write_file's content: exactly one of `content` and `contentBase64`. A message saying what's wrong, or null. */
export function writeContentProblem(args: { content?: unknown; contentBase64?: unknown }): string | null {
  const text = typeof args.content === 'string';
  const base64 = typeof args.contentBase64 === 'string';
  if (text && base64) return 'Send the file as content (text) or contentBase64 (binary), not both.';
  if (!text && !base64) return 'Send the file as content (UTF-8 text) or contentBase64 (base64, for a binary file).';
  return null;
}

/** Binary types by extension, for a name `mediaTypeFor` (text types) doesn't know. */
const BINARY_TYPES: Record<string, string> = {
  ...DOCUMENT_TYPES,
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  zip: 'application/zip',
  parquet: 'application/vnd.apache.parquet',
  xls: 'application/vnd.ms-excel',
  doc: 'application/msword',
  ppt: 'application/vnd.ms-powerpoint',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

/**
 * The media type of a file written as base64: by its first bytes for an image or a PDF, else by
 * its name (Office files, the text types write_file knows), else `application/octet-stream`.
 */
export function base64MediaType(name: string, bytes: Uint8Array): string {
  const image = sniffImage(bytes);
  if (image) return image;
  if (bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-') return 'application/pdf';
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  if (BINARY_TYPES[extension]) return BINARY_TYPES[extension]!;
  const byName = mediaTypeFor(name);
  // mediaTypeFor falls back to plain text, which a file of another name written as bytes isn't.
  const plain = byName === 'text/plain; charset=utf-8' && !['txt', 'text', 'log'].includes(extension);
  return extension && !plain ? byName : 'application/octet-stream';
}

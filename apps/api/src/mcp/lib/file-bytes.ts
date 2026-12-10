// Whole files as base64 through the file tools (contracts/agent-runs.md, "Files as base64"):
// write_file's `contentBase64` and read_file's `as: "base64"`, for binary files such as a PNG
// chart or an .xlsx an agent made in its sandbox. Plain TypeScript, no framework.
import { isUtf8 } from 'node:buffer';
import { MEDIA_TYPES as DOCUMENT_TYPES } from '../../documents/lib/formats.js';
import { holdsIconLine } from '../../item-icons/lib/keep-icon.js';
import { sniffImage } from './images.js';
import { mediaTypeFor, ToolError } from './paths.js';

const MIB = 1024 * 1024;

/** The most one file may be as base64, decoded: 25 MB. The built-in agent copies files up to the same (packages/agent-registry/tools.json, `limits`). */
export const MAX_BASE64_BYTES = 25 * MIB;

/** The longest `contentBase64` the schema takes: the cap's base64, with room for line breaks. */
export const MAX_BASE64_CHARS = Math.ceil(MAX_BASE64_BYTES / 3) * 4 + 1024 * 1024;

/** "25 MB", "1.4 MB", "812 KB". */
export function sizeWords(bytes: number): string {
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(bytes >= 10 * MIB ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const NOT_BASE64 = 'contentBase64 is not valid base64: send the file as standard base64 (A–Z, a–z, 0–9, + and /, padded with =).';

/** A base64 character: A–Z, a–z, 0–9, + and /. */
const isBase64Char = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2f;
/** Spaces and line breaks, which base64 may hold anywhere. */
const isSpace = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

/**
 * What's wrong with a `contentBase64`, read once without copying it: not standard base64 (line
 * breaks and spaces allowed), or over MAX_BASE64_BYTES decoded. A message a person can read, or
 * null. The MCP server checks it before any rule or card, so a call that would fail asks nobody.
 */
export function base64Problem(value: string): string | null {
  let count = 0;
  let padding = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (isSpace(c)) continue;
    if (c === 0x3d) {
      // `=` only at the end, at most two.
      if (++padding > 2) return NOT_BASE64;
    } else if (padding > 0 || !isBase64Char(c)) {
      return NOT_BASE64;
    }
    count++;
  }
  if (count % 4 !== 0) return NOT_BASE64;
  const decoded = (count / 4) * 3 - padding;
  if (decoded > MAX_BASE64_BYTES) return `The file is ${sizeWords(decoded)}; write_file takes files up to ${sizeWords(MAX_BASE64_BYTES)}.`;
  return null;
}

/**
 * The bytes `value` stands for: standard base64, with or without line breaks. Throws a ToolError
 * a person can read when it isn't base64 or is over MAX_BASE64_BYTES decoded, checked before
 * anything is decoded, so an over-large file is never held twice.
 */
export function decodeBase64(value: string): Buffer {
  const problem = base64Problem(value);
  if (problem) throw new ToolError(problem);
  // Node's decoder skips the spaces and line breaks the check allowed.
  return Buffer.from(value, 'base64');
}

/**
 * write_file's content: exactly one of `content` and `contentBase64`, and a `contentBase64` that
 * is base64 within the limit. A message saying what's wrong, or null.
 */
export function writeContentProblem(args: { content?: unknown; contentBase64?: unknown }): string | null {
  const text = typeof args.content === 'string';
  const base64 = typeof args.contentBase64 === 'string';
  if (text && base64) return 'Send the file as content (text) or contentBase64 (binary), not both.';
  if (!text && !base64) return 'Send the file as content (UTF-8 text) or contentBase64 (base64, for a binary file).';
  return base64 ? base64Problem(args.contentBase64 as string) : null;
}

/** Whether bytes are text: UTF-8 with no NUL, as a text file's are. */
export function isUtf8Text(bytes: Uint8Array): boolean {
  return bytes.indexOf(0) === -1 && isUtf8(bytes);
}

/**
 * What write_file writes for a file sent as base64. Text (`isUtf8Text`) is written as text is:
 * a task file and project.md as their text, with their task check and icon line; any other file
 * as its bytes with the type text gets (its own text type kept, else by its name), never made a
 * string. Other bytes are written with their own type (base64MediaType). A task file and
 * project.md must be text.
 */
export function base64Content(path: string, bytes: Buffer): { content: string | Buffer; mediaType?: string } {
  const text = isUtf8Text(bytes);
  if (holdsIconLine(path)) {
    if (!text) throw new ToolError(`${path} must be UTF-8 text: task files and project.md are Markdown. Send it as content.`);
    return { content: bytes.toString('utf8') };
  }
  if (text) return { content: bytes };
  return { content: bytes, mediaType: base64MediaType(path.split('/').pop() ?? '', bytes) };
}

/** Base64 transfers one key (a run's token, an API key) runs at once, and this API process does. */
export const MAX_TRANSFERS_PER_KEY = 2;
export const MAX_TRANSFERS = 8;

/**
 * The base64 transfers under way (read_file with `as: "base64"`, write_file with `contentBase64`):
 * each holds a whole file several times over while it runs, so a run, and the process, run only
 * so many at once. Past that a call is refused at once, saying why, and holds nothing.
 */
export class TransferLimit {
  #all = 0;
  readonly #byKey = new Map<string, number>();

  constructor(
    readonly perKey = MAX_TRANSFERS_PER_KEY,
    readonly total = MAX_TRANSFERS,
  ) {}

  /** Runs `work` while it holds one of `key`'s slots. Throws a ToolError when none is free. */
  async run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const mine = this.#byKey.get(key) ?? 0;
    if (mine >= this.perKey) {
      throw new ToolError(`${this.perKey} files are being copied as base64 for this run already. Wait for one to finish, then try again.`);
    }
    if (this.#all >= this.total) throw new ToolError('Otterflo is copying as many files as base64 as it can right now. Try again in a moment.');
    this.#byKey.set(key, mine + 1);
    this.#all++;
    try {
      return await work();
    } finally {
      this.#all--;
      const left = (this.#byKey.get(key) ?? 1) - 1;
      if (left > 0) this.#byKey.set(key, left);
      else this.#byKey.delete(key);
    }
  }
}

/** This API process's transfers. */
export const transfers = new TransferLimit();

/**
 * Binary types by extension, for a name `mediaTypeFor` (text types) doesn't know. The runner's
 * save-back reads them too, after the text ones, from packages/agent-registry/tools.json.
 */
export const BINARY_MEDIA_TYPES: Readonly<Record<string, string>> = {
  ...DOCUMENT_TYPES,
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  zip: 'application/zip',
  gz: 'application/gzip',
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
  if (BINARY_MEDIA_TYPES[extension]) return BINARY_MEDIA_TYPES[extension]!;
  const byName = mediaTypeFor(name);
  // mediaTypeFor falls back to plain text, which a file of another name written as bytes isn't.
  const plain = byName === 'text/plain; charset=utf-8' && !['txt', 'text', 'log'].includes(extension);
  return extension && !plain ? byName : 'application/octet-stream';
}

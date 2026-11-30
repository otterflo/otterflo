// Reading the parts of an Office file (a zip archive) without trusting it: only the parts asked
// for are unpacked, each at most the size its header gives (fflate never writes past it), and
// sizes and ratios that point to a zip bomb are refused before anything is unpacked
// (contracts/documents.md, "Limits"). Framework-free.
import { unzipSync } from 'fflate';
import { DocumentError, LIMITS } from './formats.js';

export interface ZipLimits {
  partBytes: number;
  totalBytes: number;
  entries: number;
  ratio: number;
  ratioFrom: number;
}

const DEFAULT_LIMITS: ZipLimits = {
  partBytes: LIMITS.zipPartBytes,
  totalBytes: LIMITS.zipTotalBytes,
  entries: LIMITS.zipEntries,
  ratio: LIMITS.zipRatio,
  ratioFrom: LIMITS.zipRatioFrom,
};

/** Names compare without case and without a leading slash, as Office readers do. */
const key = (name: string) => name.replace(/^\/+/, '').toLowerCase();

/** The archive's entries as their headers describe them, read once, before any part is unpacked. */
export class OfficeZip {
  private readonly names = new Map<string, string>();
  private unpacked = 0;
  private readonly bytes: Uint8Array;
  private readonly limits: ZipLimits;

  constructor(bytes: Uint8Array, limits: ZipLimits = DEFAULT_LIMITS) {
    this.bytes = bytes;
    this.limits = limits;
    let count = 0;
    try {
      // The filter sees every entry's header and unpacks none of them.
      unzipSync(bytes, {
        filter: (file) => {
          count++;
          if (count > limits.entries) throw new DocumentError(`This file holds more than ${limits.entries} parts, so it isn't read.`);
          this.names.set(key(file.name), file.name);
          return false;
        },
      });
    } catch (error) {
      if (error instanceof DocumentError) throw error;
      throw new DocumentError("This file isn't a readable zip archive: it may be damaged.");
    }
  }

  has(name: string): boolean {
    return this.names.has(key(name));
  }

  /** The bytes of one part, or null when the archive has none by that name. */
  bytesOf(name: string): Uint8Array | null {
    const real = this.names.get(key(name));
    if (real === undefined) return null;
    let refused: string | null = null;
    let out: Record<string, Uint8Array>;
    try {
      out = unzipSync(this.bytes, {
        filter: (file) => {
          if (file.name !== real) return false;
          if (file.compression !== 0 && file.compression !== 8) {
            refused = `The part ${real} is packed in a way that isn't supported (method ${file.compression}).`;
            return false;
          }
          if (file.originalSize > this.limits.partBytes) {
            refused = `The part ${real} unpacks to more than ${Math.round(this.limits.partBytes / 1024 / 1024)} MiB, so the file isn't read.`;
            return false;
          }
          if (file.originalSize > this.limits.ratioFrom && file.originalSize > Math.max(file.size, 1) * this.limits.ratio) {
            refused = `The part ${real} unpacks to more than ${this.limits.ratio} times its size: the file looks like a zip bomb, so it isn't read.`;
            return false;
          }
          if (this.unpacked + file.originalSize > this.limits.totalBytes) {
            refused = `This file unpacks to more than ${Math.round(this.limits.totalBytes / 1024 / 1024)} MiB, so it isn't read.`;
            return false;
          }
          this.unpacked += file.originalSize;
          return true;
        },
      });
    } catch {
      throw new DocumentError(`The part ${real} can't be unpacked: the file may be damaged.`);
    }
    if (refused) throw new DocumentError(refused);
    return out[real] ?? null;
  }

  /** A part as UTF-8 text (a byte order mark is dropped), or null when there is none. */
  textOf(name: string): string | null {
    const bytes = this.bytesOf(name);
    if (!bytes) return null;
    return new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  }
}

/**
 * Where a relationship's target points, from the folder of the part that names it:
 * ("xl/workbook.xml", "worksheets/sheet1.xml") → "xl/worksheets/sheet1.xml"; an absolute
 * target ("/xl/worksheets/sheet1.xml") is from the archive's root.
 */
export function resolveTarget(from: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = from.split('/').slice(0, -1);
  for (const segment of target.split('/')) {
    if (segment === '..') parts.pop();
    else if (segment !== '.' && segment !== '') parts.push(segment);
  }
  return parts.join('/');
}

/** "xl/workbook.xml" → "xl/_rels/workbook.xml.rels". */
export function relsPathOf(part: string): string {
  const parts = part.split('/');
  const name = parts.pop()!;
  return [...parts, '_rels', `${name}.rels`].join('/');
}

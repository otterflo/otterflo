// A small tar writer and reader for Docker's archive API (PUT and GET /containers/{id}/archive).
// It writes USTAR headers, with PAX records for long or non-ASCII paths, and reads what Go's
// archive/tar writes: USTAR, PAX and GNU long names.

const BLOCK = 512;
const MAX_OCTAL_SIZE = 0o77777777777;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface TarEntryInput {
  /** Relative path inside the archive, with `/` separators. */
  path: string;
  type?: 'file' | 'directory';
  content?: Uint8Array;
  mode?: number;
  uid?: number;
  gid?: number;
  mtime?: Date;
}

export interface TarEntry {
  path: string;
  type: 'file' | 'directory' | 'symlink' | 'other';
  mode: number;
  size: number;
  content: Uint8Array;
  linkTarget?: string;
}

export function createTar(entries: TarEntryInput[]): Buffer {
  const parts: Uint8Array[] = [];
  for (const entry of entries) {
    const type = entry.type ?? 'file';
    const content = type === 'file' ? (entry.content ?? new Uint8Array()) : new Uint8Array();
    let path = entry.path.replace(/^\/+/, '');
    if (!path) throw new Error('A tar entry needs a path.');
    if (type === 'directory' && !path.endsWith('/')) path += '/';
    const mtime = Math.floor((entry.mtime ?? new Date()).getTime() / 1000);

    const pax: Record<string, string> = {};
    const fields = splitName(path);
    if (!fields) pax.path = path;
    if (content.length > MAX_OCTAL_SIZE) pax.size = String(content.length);
    if (Object.keys(pax).length > 0) {
      const records = encoder.encode(paxRecords(pax));
      parts.push(header({ name: paxName(path), size: records.length, type: 'x', mode: 0o644, uid: 0, gid: 0, mtime }));
      parts.push(records, padding(records.length));
    }

    parts.push(
      header({
        name: fields?.name ?? asciiFallback(path).slice(-100),
        prefix: fields?.prefix ?? '',
        size: content.length > MAX_OCTAL_SIZE ? 0 : content.length,
        type: type === 'directory' ? '5' : '0',
        mode: entry.mode ?? (type === 'directory' ? 0o755 : 0o644),
        uid: entry.uid ?? 0,
        gid: entry.gid ?? 0,
        mtime,
      }),
    );
    if (content.length > 0) parts.push(content, padding(content.length));
  }
  parts.push(new Uint8Array(BLOCK * 2));
  return Buffer.concat(parts);
}

export function readTar(archive: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let pending: { path?: string; size?: number; linkTarget?: string } = {};

  while (offset + BLOCK <= archive.length) {
    const block = archive.subarray(offset, offset + BLOCK);
    if (block.every((byte) => byte === 0)) break;
    if (!checksumMatches(block)) throw new Error('The archive is damaged: a header checksum does not match.');

    const typeflag = String.fromCharCode(block[156] ?? 0);
    const magic = decoder.decode(block.subarray(257, 263));
    const ustar = magic === 'ustar\0';
    let size = readNumber(block.subarray(124, 136));
    if (typeflag !== 'x' && typeflag !== 'g' && pending.size !== undefined) size = pending.size;
    const dataStart = offset + BLOCK;
    const data = archive.subarray(dataStart, dataStart + size);
    if (data.length < size) throw new Error('The archive is cut short.');
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    if (typeflag === 'x') {
      const records = parsePax(data);
      pending = {
        ...pending,
        ...(records.path !== undefined ? { path: records.path } : {}),
        ...(records.size !== undefined ? { size: Number(records.size) } : {}),
        ...(records.linkpath !== undefined ? { linkTarget: records.linkpath } : {}),
      };
      continue;
    }
    if (typeflag === 'g') continue;
    if (typeflag === 'L') {
      pending.path = cString(data);
      continue;
    }
    if (typeflag === 'K') {
      pending.linkTarget = cString(data);
      continue;
    }

    const name = cString(block.subarray(0, 100));
    const prefix = ustar ? cString(block.subarray(345, 500)) : '';
    const path = pending.path ?? (prefix ? `${prefix}/${name}` : name);
    const linkTarget = pending.linkTarget ?? cString(block.subarray(157, 257));
    const type = typeflag === '0' || typeflag === '\0' || typeflag === '7' ? 'file' : typeflag === '5' ? 'directory' : typeflag === '2' ? 'symlink' : 'other';
    entries.push({
      path: path.replace(/^\.\//, '').replace(/\/$/, ''),
      type,
      mode: readNumber(block.subarray(100, 108)),
      size,
      content: type === 'file' ? data : new Uint8Array(),
      ...(type === 'symlink' ? { linkTarget } : {}),
    });
    pending = {};
  }
  return entries;
}

function header(fields: {
  name: string;
  prefix?: string;
  size: number;
  type: string;
  mode: number;
  uid: number;
  gid: number;
  mtime: number;
}): Uint8Array {
  const block = new Uint8Array(BLOCK);
  writeString(block, 0, 100, fields.name);
  writeOctal(block, 100, 8, fields.mode & 0o7777);
  writeOctal(block, 108, 8, fields.uid);
  writeOctal(block, 116, 8, fields.gid);
  writeOctal(block, 124, 12, fields.size);
  writeOctal(block, 136, 12, fields.mtime);
  block.fill(0x20, 148, 156);
  block[156] = fields.type.charCodeAt(0);
  writeString(block, 257, 6, 'ustar\0');
  writeString(block, 263, 2, '00');
  writeString(block, 345, 155, fields.prefix ?? '');
  let sum = 0;
  for (const byte of block) sum += byte;
  writeString(block, 148, 8, `${sum.toString(8).padStart(6, '0')}\0 `);
  return block;
}

/** USTAR name and prefix fields for an ASCII path, or null when it needs a PAX record. */
function splitName(path: string): { name: string; prefix: string } | null {
  if (!/^[\x20-\x7e]*$/.test(path)) return null;
  if (path.length <= 100) return { name: path, prefix: '' };
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
  for (let i = trimmed.indexOf('/'); i !== -1; i = trimmed.indexOf('/', i + 1)) {
    const prefix = trimmed.slice(0, i);
    const name = path.slice(i + 1);
    if (prefix.length <= 155 && name.length <= 100 && name.length > 0) return { name, prefix };
  }
  return null;
}

function paxRecords(values: Record<string, string>): string {
  let out = '';
  for (const [key, value] of Object.entries(values)) {
    const body = ` ${key}=${value}\n`;
    const bodyLength = encoder.encode(body).length;
    // The length counts its own digits.
    let length = bodyLength + String(bodyLength).length;
    if (String(length).length !== String(bodyLength).length) length = bodyLength + String(length).length;
    out += `${length}${body}`;
  }
  return out;
}

function parsePax(bytes: Uint8Array): Record<string, string> {
  const values: Record<string, string> = {};
  let offset = 0;
  while (offset < bytes.length) {
    let space = offset;
    while (space < bytes.length && bytes[space] !== 0x20) space++;
    const length = Number(decoder.decode(bytes.subarray(offset, space)));
    if (!Number.isInteger(length) || length <= 0) break;
    const record = decoder.decode(bytes.subarray(space + 1, offset + length - 1));
    const equals = record.indexOf('=');
    if (equals > 0) values[record.slice(0, equals)] = record.slice(equals + 1);
    offset += length;
  }
  return values;
}

function paxName(path: string): string {
  const base = asciiFallback(path.replace(/\/$/, '').split('/').pop() ?? 'entry');
  return `PaxHeaders/${base}`.slice(0, 100);
}

function asciiFallback(value: string): string {
  return value.replace(/[^\x20-\x7e]/g, '_');
}

function writeString(block: Uint8Array, offset: number, length: number, value: string) {
  const bytes = encoder.encode(value);
  block.set(bytes.subarray(0, length), offset);
}

function writeOctal(block: Uint8Array, offset: number, length: number, value: number) {
  writeString(block, offset, length, `${Math.max(0, Math.floor(value)).toString(8).padStart(length - 1, '0')}\0`);
}

function readNumber(field: Uint8Array): number {
  if (field.length > 0 && ((field[0] ?? 0) & 0x80) !== 0) {
    // Base-256, used by GNU tar and Go for large values.
    let value = (field[0] ?? 0) & 0x7f;
    for (let i = 1; i < field.length; i++) value = value * 256 + (field[i] ?? 0);
    return value;
  }
  const text = decoder.decode(field).replace(/\0.*$/s, '').trim();
  return text ? parseInt(text, 8) : 0;
}

function cString(bytes: Uint8Array): string {
  const end = bytes.indexOf(0);
  return decoder.decode(end === -1 ? bytes : bytes.subarray(0, end));
}

function checksumMatches(block: Uint8Array): boolean {
  const stored = readNumber(block.subarray(148, 156));
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : (block[i] ?? 0);
  return stored === sum;
}

function padding(length: number): Uint8Array {
  const remainder = length % BLOCK;
  return new Uint8Array(remainder === 0 ? 0 : BLOCK - remainder);
}

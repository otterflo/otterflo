// Uploads of skills (contracts/skills.md, "Imports"): a skill folder, or a `.zip` holding one or
// more, from a person's computer. The zip is unpacked without trusting it (its central directory
// read first: paths that leave the folder, links, zip bombs and sizes refused before anything is
// unpacked), in a document worker's thread. An upload is refused whole on any problem, before
// anything is written. Also the multipart form the route reads. Framework-free.
import { unzipSync } from 'fflate';
import { isSkillFileName } from './skill-file.js';
import { SKILL_LIMITS } from './skill-types.js';

export class UploadRefused extends Error {}

export interface UploadedFile {
  /** Its path in what the person picked: `launch-email/SKILL.md`. */
  path: string;
  bytes: Uint8Array;
}

/** A skill found in an upload: its folder's name and its files, by their path in the folder. */
export interface UploadedSkill {
  folder: string;
  files: UploadedFile[];
}

export const UPLOAD_LIMITS = {
  /** The whole upload, packed or not. */
  bytes: 32 * 1024 * 1024,
  /** Entries in a zip. */
  entries: 2_000,
  /** An entry over 1 MiB that unpacks to more than this many times its packed size is a zip bomb. */
  ratio: 200,
  ratioFrom: 1024 * 1024,
  /** Skills in one upload. */
  skills: 50,
} as const;

/** Files every upload leaves out: the Mac's and Windows's own. */
const JUNK = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)/i;

/** A path inside an upload, as given: plain segments only. Throws for one that leaves its folder. */
export function cleanUploadPath(path: string): string {
  if (path.includes('\0') || path.includes('\\')) throw new UploadRefused(`${path} isn't a path a skill can hold.`);
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) throw new UploadRefused(`${path} is an absolute path: an upload holds only paths inside its folder.`);
  const segments = path.split('/').filter((segment) => segment !== '');
  if (!segments.length || segments.some((segment) => segment === '..' || segment === '.')) throw new UploadRefused(`${path} leaves its folder.`);
  return segments.join('/');
}

interface ZipEntry {
  name: string;
  compressedSize: number;
  size: number;
  method: number;
  link: boolean;
  folder: boolean;
}

/** The zip's entries as its central directory gives them, before anything is unpacked. */
export function zipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end of central directory record: its signature, searched from the end (a comment may follow it).
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new UploadRefused("This file isn't a zip archive, or it is damaged.");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count > UPLOAD_LIMITS.entries) throw new UploadRefused(`This zip holds more than ${UPLOAD_LIMITS.entries} entries.`);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new UploadRefused('This zip is damaged: its list of files cannot be read.');
    const madeBy = view.getUint16(at + 4, true) >> 8;
    const method = view.getUint16(at + 10, true);
    const compressedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const external = view.getUint32(at + 38, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    // Unix (3) and macOS (19) keep the file's mode in the external attributes' high half.
    const mode = external >>> 16;
    const link = (madeBy === 3 || madeBy === 19) && (mode & 0o170000) === 0o120000;
    entries.push({ name, compressedSize, size, method, link, folder: name.endsWith('/') });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/**
 * Unpacks a zip of skills, refusing it whole for a path that leaves its folder, an absolute path,
 * a link, a zip bomb, or an archive that unpacks past the upload's size.
 */
export function unpackZip(bytes: Uint8Array): UploadedFile[] {
  if (bytes.length > UPLOAD_LIMITS.bytes) throw new UploadRefused(`An upload holds at most ${UPLOAD_LIMITS.bytes / 1024 / 1024} MiB.`);
  const entries = zipEntries(bytes);
  let total = 0;
  for (const entry of entries) {
    if (JUNK.test(entry.name)) continue;
    if (entry.link) throw new UploadRefused(`${entry.name} is a link: an upload holds only files.`);
    cleanUploadPath(entry.name);
    if (entry.folder) continue;
    if (entry.method !== 0 && entry.method !== 8) throw new UploadRefused(`${entry.name} is packed in a way that isn't supported.`);
    if (entry.size > UPLOAD_LIMITS.ratioFrom && entry.size > Math.max(entry.compressedSize, 1) * UPLOAD_LIMITS.ratio) throw new UploadRefused(`${entry.name} unpacks to far more than its size: the file looks like a zip bomb.`);
    total += entry.size;
    if (total > UPLOAD_LIMITS.bytes) throw new UploadRefused(`This zip unpacks to more than ${UPLOAD_LIMITS.bytes / 1024 / 1024} MiB.`);
  }
  let unpacked: Record<string, Uint8Array>;
  let seen = 0;
  try {
    unpacked = unzipSync(bytes, {
      filter: (file) => {
        if (file.name.endsWith('/') || JUNK.test(file.name)) return false;
        seen += file.originalSize;
        if (seen > UPLOAD_LIMITS.bytes) throw new UploadRefused(`This zip unpacks to more than ${UPLOAD_LIMITS.bytes / 1024 / 1024} MiB.`);
        return true;
      },
    });
  } catch (error) {
    if (error instanceof UploadRefused) throw error;
    throw new UploadRefused("This zip can't be unpacked: it may be damaged.");
  }
  return Object.entries(unpacked).map(([name, data]) => ({ path: cleanUploadPath(name), bytes: data }));
}

const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/**
 * The skills in an upload: every folder holding a SKILL.md, the outermost one when a skill holds
 * another. `fallbackName` names a skill whose SKILL.md is at the upload's top (the zip's name).
 * Refused whole when it holds no SKILL.md, or a skill with more than 50 files, more than 5 MiB, or
 * files more than 3 folders deep.
 */
export function skillsIn(files: readonly UploadedFile[], fallbackName: string): UploadedSkill[] {
  const kept = files.filter((file) => !JUNK.test(file.path));
  const folders = [...new Set(kept.filter((file) => isSkillFileName(file.path.split('/').at(-1)!)).map((file) => dirOf(file.path)))].sort((a, b) => a.length - b.length);
  const roots: string[] = [];
  for (const folder of folders) if (!roots.some((root) => root === '' || folder === root || folder.startsWith(`${root}/`))) roots.push(folder);
  if (!roots.length) throw new UploadRefused('There is no SKILL.md in it: a skill is a folder with a SKILL.md.');
  if (roots.length > UPLOAD_LIMITS.skills) throw new UploadRefused(`An upload holds at most ${UPLOAD_LIMITS.skills} skills.`);
  return roots.map((root) => {
    const inside = kept
      .filter((file) => root === '' || file.path.startsWith(`${root}/`))
      .map((file) => ({ path: root === '' ? file.path : file.path.slice(root.length + 1), bytes: file.bytes }));
    const folder = root === '' ? fallbackName : root.split('/').at(-1)!;
    const others = inside.filter((file) => file.path.toLowerCase() !== 'skill.md');
    if (others.length > SKILL_LIMITS.files) throw new UploadRefused(`${folder} holds more than ${SKILL_LIMITS.files} files.`);
    if (inside.reduce((sum, file) => sum + file.bytes.length, 0) > SKILL_LIMITS.bytes) throw new UploadRefused(`${folder} holds more than ${SKILL_LIMITS.bytes / 1024 / 1024} MiB.`);
    const deep = others.find((file) => file.path.split('/').length - 1 > SKILL_LIMITS.depth);
    if (deep) throw new UploadRefused(`${folder}/${deep.path} is more than ${SKILL_LIMITS.depth} folders deep.`);
    return { folder, files: inside };
  });
}

/** One part of a multipart form. */
export interface FormPart {
  name: string;
  filename: string | null;
  data: Buffer;
}

/** Reads a `multipart/form-data` body: its fields and files, in order. */
export function parseMultipart(body: Buffer, contentType: string): FormPart[] {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const mark = boundary?.[1] ?? boundary?.[2];
  if (!mark) throw new UploadRefused('The upload is not a form.');
  const delimiter = Buffer.from(`--${mark}`);
  const parts: FormPart[] = [];
  let at = body.indexOf(delimiter);
  while (at !== -1) {
    const start = at + delimiter.length;
    if (body.subarray(start, start + 2).toString() === '--') break;
    const headersEnd = body.indexOf('\r\n\r\n', start);
    if (headersEnd === -1) break;
    const headers = body.subarray(start, headersEnd).toString('utf8');
    const next = body.indexOf(delimiter, headersEnd + 4);
    if (next === -1) break;
    const data = body.subarray(headersEnd + 4, next - 2);
    const disposition = /content-disposition:[^\r\n]*/i.exec(headers)?.[0] ?? '';
    const name = /\bname="([^"]*)"/i.exec(disposition)?.[1] ?? '';
    const filenameStar = /\bfilename\*=(?:UTF-8'')?([^;\r\n]+)/i.exec(disposition)?.[1];
    const filename = filenameStar ? decodeURIComponent(filenameStar.replace(/^"|"$/g, '')) : (/\bfilename="([^"]*)"/i.exec(disposition)?.[1] ?? null);
    parts.push({ name, filename, data: Buffer.from(data) });
    at = next;
  }
  return parts;
}

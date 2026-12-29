// The company's logo as a file (contracts/onboarding.md, "Company"): what a person may drop, the
// checks it gets, and the name it is kept under. Framework-free.
import { invalid } from '../../common/lib/errors.js';

/** Images a person may drop as their logo. */
export const LOGO_UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'] as const;
export type LogoUploadType = (typeof LOGO_UPLOAD_TYPES)[number];
/** A dropped logo, base64: at most 1 MB once decoded. */
export const LOGO_UPLOAD_BYTES = 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
};

export interface LogoFile {
  bytes: Buffer;
  mediaType: string;
}

/** Whether bytes are what their media type says: a dropped file's type is the browser's guess. */
function looksLike(bytes: Buffer, mediaType: string): boolean {
  if (mediaType === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mediaType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8;
  if (mediaType === 'image/gif') return bytes.subarray(0, 4).toString('latin1') === 'GIF8';
  if (mediaType === 'image/webp') return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  if (mediaType === 'image/svg+xml') return /<svg[\s>]/i.test(bytes.subarray(0, 4096).toString('utf8'));
  return false;
}

/**
 * A dropped logo's bytes; 400 when it isn't a picture we take. An SVG is kept as it came: wherever
 * the API serves one, it is sandboxed and loads nothing (`sendImage`).
 */
export function droppedLogo(file: { data: string; mediaType?: string }): LogoFile {
  const { mediaType } = file;
  if (!mediaType || !(LOGO_UPLOAD_TYPES as readonly string[]).includes(mediaType)) throw invalid(`A dropped logo needs its mediaType: ${LOGO_UPLOAD_TYPES.join(', ')}.`);
  const bytes = Buffer.from(file.data, 'base64');
  if (!bytes.length) throw invalid('The dropped logo is empty.');
  if (bytes.length > LOGO_UPLOAD_BYTES) throw invalid('The logo can be at most 1 MB.');
  if (!looksLike(bytes, mediaType)) throw invalid(`The dropped file isn't ${mediaType}.`);
  return { bytes, mediaType };
}

/** The name a logo is kept under: `logo.png`, or `logo-2.png` in a folder that has one already. */
export function logoFileName(mediaType: string, taken: Iterable<string> = []): string {
  const names = new Set([...taken].map((name) => name.toLowerCase()));
  const extension = EXTENSIONS[mediaType] ?? 'png';
  let name = `logo.${extension}`;
  for (let n = 2; names.has(name); n++) name = `logo-${n}.${extension}`;
  return name;
}

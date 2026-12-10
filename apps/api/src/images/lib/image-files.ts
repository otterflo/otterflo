// What generate_image reads and writes (contracts/model-routing.md, "Images"): reference images
// known by their first bytes, a made image's size from its PNG header, and the names it saves
// under. Framework-free.

/** The kinds of image a reference may be: what Google's image models take inline, and Otterflo reads. */
export type ImageKind = 'png' | 'jpeg' | 'webp';

export const MEDIA_TYPES: Record<ImageKind, 'image/png' | 'image/jpeg' | 'image/webp'> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
const EXTENSIONS: Record<ImageKind, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** An image's kind by its first bytes, or null when it is none of PNG, JPEG and WebP. */
export function imageKind(bytes: Uint8Array): ImageKind | null {
  const head = Buffer.from(bytes.subarray(0, 12));
  if (head.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

/** A PNG's width and height, from its header, or null when the bytes aren't a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const data = Buffer.from(bytes);
  if (data.length < 24 || !data.subarray(0, 8).equals(PNG_SIGNATURE) || data.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

/** A file's extension for an image kind. */
export const extensionOf = (kind: ImageKind): string => EXTENSIONS[kind];

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The name an image gets when the agent names no place for it, as a pasted image's is named
 * ("Image 2026-12-09 at 18.42.07.png"; the run's line says "Generated Image …"), in UTC: the API
 * doesn't know the person's time zone.
 */
export function generatedImageName(at: Date, kind: ImageKind = 'png'): string {
  const day = `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
  const time = `${pad(at.getUTCHours())}.${pad(at.getUTCMinutes())}.${pad(at.getUTCSeconds())}`;
  return `Image ${day} at ${time}.${EXTENSIONS[kind]}`;
}

/** "hero.png" → "hero 2.png": the first name of `name`, " 2", " 3"…, that `taken` doesn't have (compared without case). */
export function freeName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((each) => each.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}${ext}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

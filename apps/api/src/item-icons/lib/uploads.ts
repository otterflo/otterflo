// Uploaded icon images (contracts/icons-and-design-links.md, "Routes"): PNG, JPEG or GIF, told by
// their first bytes, never by what the client says alone, and never SVG. Framework-free.

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
/** Uploads a workspace keeps at most. */
export const MAX_UPLOADS = 200;
export const UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/gif'] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const GIF87 = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61];
const GIF89 = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];

const startsWith = (bytes: Uint8Array, signature: number[]) => bytes.length >= signature.length && signature.every((byte, i) => bytes[i] === byte);

/** The image type `bytes` start as, or null for anything else (SVG, WebP, text). */
export function imageTypeOf(bytes: Uint8Array): UploadType | null {
  if (startsWith(bytes, PNG)) return 'image/png';
  if (startsWith(bytes, JPEG)) return 'image/jpeg';
  if (startsWith(bytes, GIF87) || startsWith(bytes, GIF89)) return 'image/gif';
  return null;
}

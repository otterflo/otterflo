// Images for MCP read_file (contracts/agent-runs.md, "Images in a run"): PNG, JPEG, GIF and WebP,
// known by their first bytes, within the strictest of the providers' limits. No resizing: an
// image past a limit gets its details and a note. The runner checks attached images the same way
// (apps/runner/src/images.rs); keep the limits in step.

/** Anthropic's limit per image: the strictest. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Anthropic's limit per side. */
export const MAX_IMAGE_SIDE = 8_000;

const IMAGE_NAME = /\.(png|jpe?g|gif|webp)$/i;

/** Whether a file may be an image, by its stored type or its name: worth reading to find out. */
export function maybeImage(path: string, mediaType: string | null | undefined): boolean {
  return (mediaType ?? '').toLowerCase().startsWith('image/') || IMAGE_NAME.test(path);
}

/** The image type of `bytes` by its first bytes, or null. */
export function sniffImage(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null {
  const starts = (...values: number[]) => values.every((value, i) => bytes[i] === value);
  const ascii = (at: number, text: string) => [...text].every((char, i) => bytes[at + i] === char.charCodeAt(0));
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'image/gif';
  if (bytes.length >= 12 && ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  return null;
}

const be16 = (b: Uint8Array, at: number) => (at + 1 < b.length ? (b[at]! << 8) | b[at + 1]! : null);
const le16 = (b: Uint8Array, at: number) => (at + 1 < b.length ? b[at]! | (b[at + 1]! << 8) : null);
const be32 = (b: Uint8Array, at: number) => (at + 3 < b.length ? ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]! : null);
const le24 = (b: Uint8Array, at: number) => (at + 2 < b.length ? b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) : null);

/** Width and height from the image's header, or null when they can't be read. */
export function imageSize(bytes: Uint8Array, mimeType: string): { width: number; height: number } | null {
  const size = (width: number | null, height: number | null) => (width !== null && height !== null ? { width, height } : null);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  switch (mimeType) {
    case 'image/png':
      return tag(12) === 'IHDR' ? size(be32(bytes, 16), be32(bytes, 20)) : null;
    case 'image/gif':
      return size(le16(bytes, 6), le16(bytes, 8));
    case 'image/webp': {
      const chunk = tag(12);
      if (chunk === 'VP8X') {
        const w = le24(bytes, 24);
        const h = le24(bytes, 27);
        return size(w === null ? null : w + 1, h === null ? null : h + 1);
      }
      if (chunk === 'VP8L' && bytes.length >= 25) {
        const bits = (bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24)) >>> 0;
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        const w = le16(bytes, 26);
        const h = le16(bytes, 28);
        return size(w === null ? null : w & 0x3fff, h === null ? null : h & 0x3fff);
      }
      return null;
    }
    case 'image/jpeg':
      return jpegSize(bytes);
    default:
      return null;
  }
}

/** Walks a JPEG's markers to its first start-of-frame. */
function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  let at = 2;
  while (at + 3 < b.length) {
    while (b[at] === 0xff && b[at + 1] === 0xff) at += 1;
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    at += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = be16(b, at + 3);
      const width = be16(b, at + 5);
      return width !== null && height !== null ? { width, height } : null;
    }
    const length = be16(b, at);
    if (length === null) return null;
    at += length;
  }
  return null;
}

/** Sizes as people read them. */
export const sizeText = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.ceil(bytes / 1000)} KB`);

export type CheckedImage =
  | { kind: 'image'; mimeType: string; data: string; width: number; height: number }
  | { kind: 'refused'; note: string }
  | { kind: 'not-image' };

/** Checks a file's bytes: an image within the limits, one past them with a note, or no image at all. */
export function checkImage(bytes: Uint8Array): CheckedImage {
  const mimeType = sniffImage(bytes);
  if (!mimeType) return { kind: 'not-image' };
  if (bytes.length > MAX_IMAGE_BYTES) {
    return { kind: 'refused', note: `This image is ${sizeText(bytes.length)}, and images are shown up to 5 MiB, so only its details are shown.` };
  }
  const size = imageSize(bytes, mimeType);
  if (!size || !size.width || !size.height) return { kind: 'refused', note: "This image's size in pixels couldn't be read, so only its details are shown." };
  if (size.width > MAX_IMAGE_SIDE || size.height > MAX_IMAGE_SIDE) {
    return {
      kind: 'refused',
      note: `This image is ${size.width} × ${size.height} pixels, and images are shown up to ${MAX_IMAGE_SIDE} pixels a side, so only its details are shown.`,
    };
  }
  return { kind: 'image', mimeType, data: Buffer.from(bytes).toString('base64'), ...size };
}

// Images on a write card (contracts/plugins.md, "Images on a card", W125): a post's image linked
// from another site is fetched by the API, so the web app's Content-Security-Policy stays strict
// (images from Otterflo's own services only). Only images in the card's own preview, only raster
// images checked by their first bytes, at most MAX_IMAGE_BYTES, kept a few minutes. The fetch goes
// through the onboarding lookup's guard (onboarding/lib/safe-fetch.ts): http(s) on ports 80 and 443,
// never a private address, every redirect checked again, no cookies and no credentials sent.
// Framework-free.
import { DEFAULT_FETCH_POLICY, type FetchPolicy } from '../../onboarding/lib/safe-fetch.js';
import { mediaOf } from './cards.js';

/** The largest image a card shows: a post's photo, not a file transfer. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** How long a fetched image is kept, here and in the browser. */
export const IMAGE_CACHE_SECONDS = 300;

/** The Nest token for the fetcher's policy: the e2e tests point it at a local server. */
export const CARD_MEDIA_FETCH_POLICY = Symbol('CARD_MEDIA_FETCH_POLICY');

export const CARD_MEDIA_USER_AGENT = 'Mozilla/5.0 (compatible; OtterfloBot/1.0; +https://otterflo.com/bot) card preview';

export const DEFAULT_CARD_MEDIA_POLICY: FetchPolicy = {
  ...DEFAULT_FETCH_POLICY,
  timeoutMs: 8_000,
  maxBytes: MAX_IMAGE_BYTES,
  maxRedirects: 3,
  userAgent: CARD_MEDIA_USER_AGENT,
};

/** The image types a card shows. SVG is never one: it can carry scripts. */
export type CardImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/**
 * What an image is, by its first bytes, whatever its server says: PNG, JPEG, GIF or WebP, or null
 * for anything else (SVG, HTML, a PDF named `.png`).
 */
export function imageTypeOf(bytes: Uint8Array): CardImageType | null {
  const starts = (...prefix: number[]) => bytes.length >= prefix.length && prefix.every((byte, index) => bytes[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38, 0x37, 0x61) || starts(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)) return 'image/gif';
  // RIFF, then the size, then WEBP.
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes.length >= 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

/**
 * The images a write card shows from other sites, each once: `plugin.preview.media` items of kind
 * `image` with a `url`, and those of the batch's other posts (`plugin.inputs`, in the field the
 * preview names). Workspace files (`path`) aren't here: the web app reads those from storage.
 */
export function cardImageUrls(plugin: unknown): string[] {
  const card = objectOf(plugin);
  const preview = objectOf(card.preview);
  const field = objectOf(preview.paths).media;
  const calls = preview.kind === 'post' && typeof field === 'string' && Array.isArray(card.inputs) ? card.inputs.flatMap((call) => mediaOf(objectOf(call)[field])) : [];
  const urls = [...(Array.isArray(preview.media) ? preview.media : []), ...calls]
    .map(objectOf)
    .filter((item) => item.kind === 'image')
    .map((item) => item.url)
    .filter((url): url is string => typeof url === 'string' && url.length > 0);
  return [...new Set(urls)];
}

const objectOf = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});

/** A fetched image, as served. */
export interface CardImage {
  bytes: Buffer;
  mediaType: CardImageType;
}

/**
 * Images fetched in the last few minutes, by URL, so a card drawn again (another tab, the Inbox and
 * the chat) doesn't fetch again. Who may see one is checked before the cache is read. Bounded in
 * entries and bytes; the oldest go first.
 */
export class ImageCache {
  private readonly entries = new Map<string, { image: CardImage; until: number }>();
  private bytes = 0;

  constructor(
    private readonly maxEntries = 64,
    private readonly maxBytes = 64 * 1024 * 1024,
    private readonly now: () => number = Date.now,
  ) {}

  get(url: string): CardImage | null {
    const found = this.entries.get(url);
    if (!found) return null;
    if (found.until <= this.now()) {
      this.drop(url);
      return null;
    }
    return found.image;
  }

  set(url: string, image: CardImage, seconds = IMAGE_CACHE_SECONDS): void {
    this.drop(url);
    this.entries.set(url, { image, until: this.now() + seconds * 1000 });
    this.bytes += image.bytes.length;
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries && this.bytes <= this.maxBytes) break;
      this.drop(key);
    }
  }

  private drop(url: string): void {
    const found = this.entries.get(url);
    if (!found) return;
    this.bytes -= found.image.bytes.length;
    this.entries.delete(url);
  }
}

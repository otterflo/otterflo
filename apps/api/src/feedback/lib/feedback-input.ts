// What a person may send as feedback, and how it is cleaned before it is kept (contracts/product-api.md,
// "Feedback (hosted)"). Framework-free, with relative imports only, so the entity can use it.
import { clipText, safeText } from '../../common/lib/safe-text.js';

/** `app_request`: Discover's Request an app (contracts/lookups.md, "Requests"), "<name>: <why>". */
export const FEEDBACK_KINDS = ['feedback', 'bug', 'support', 'app_request'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const SCREENSHOT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ScreenshotType = (typeof SCREENSHOT_TYPES)[number];

export const FEEDBACK_LIMITS = {
  messageChars: 5000,
  pageChars: 500,
  versionChars: 40,
  noteChars: 8000,
  /** A screenshot once decoded. */
  screenshotBytes: 5 * 1024 * 1024,
  /** Feedback one person may send in an hour. */
  perPersonHour: 10,
} as const;

/** The longest base64 a screenshot of the most bytes takes. */
export const SCREENSHOT_BASE64_CHARS = Math.ceil(FEEDBACK_LIMITS.screenshotBytes / 3) * 4;

/** Thrown for input outside the rules, with the words the person's form shows. */
export class FeedbackInputError extends Error {}

/** The message, trimmed and storable; an empty one is refused. */
export function cleanMessage(message: string): string {
  const clean = safeText(message).trim();
  if (!clean) throw new FeedbackInputError('Write a message first.');
  if (Array.from(clean).length > FEEDBACK_LIMITS.messageChars) throw new FeedbackInputError(`Keep the message under ${FEEDBACK_LIMITS.messageChars.toLocaleString('en-US')} characters.`);
  return clean;
}

/** The app's path, without what follows a `?` or `#` (queries can carry tokens); null unless it starts with `/`. */
export function cleanPage(page: string | null | undefined): string | null {
  if (typeof page !== 'string') return null;
  const path = safeText(page).split(/[?#]/)[0]!.trim();
  return path.startsWith('/') ? clipText(path, FEEDBACK_LIMITS.pageChars) : null;
}

/** "0.20.0", "Development build": short, one line. */
export function cleanVersion(version: string | null | undefined): string | null {
  if (typeof version !== 'string') return null;
  const line = safeText(version).replace(/\s+/g, ' ').trim();
  return line ? clipText(line, FEEDBACK_LIMITS.versionChars) : null;
}

/** The console note as the person saw it, storable; empty is none. */
export function cleanNote(note: string | null | undefined): string | null {
  if (typeof note !== 'string') return null;
  const clean = safeText(note).trim();
  if (!clean) return null;
  if (Array.from(clean).length > FEEDBACK_LIMITS.noteChars) throw new FeedbackInputError(`The console note can be at most ${FEEDBACK_LIMITS.noteChars.toLocaleString('en-US')} characters.`);
  return clean;
}

const SIGNATURES: Record<ScreenshotType, (bytes: Buffer) => boolean> = {
  'image/png': (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (bytes) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/webp': (bytes) => bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP',
};

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The screenshot's bytes, checked: base64, at most 5 MiB, and really the type it says it is. */
export function decodeScreenshot(input: { mediaType: string; data: string } | null | undefined): { type: ScreenshotType; bytes: Buffer } | null {
  if (!input) return null;
  const type = input.mediaType as ScreenshotType;
  if (!(SCREENSHOT_TYPES as readonly string[]).includes(type)) throw new FeedbackInputError('Attach a PNG, JPEG or WebP picture.');
  const data = input.data.replace(/\s+/g, '');
  if (data.length > SCREENSHOT_BASE64_CHARS + 4) throw new FeedbackInputError('Attach a picture under 5 MB.');
  if (!data || data.length % 4 !== 0 || !BASE64.test(data)) throw new FeedbackInputError("The screenshot couldn't be read. Attach it again.");
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > FEEDBACK_LIMITS.screenshotBytes) throw new FeedbackInputError('Attach a picture under 5 MB.');
  if (!SIGNATURES[type](bytes)) throw new FeedbackInputError(`The screenshot isn't a ${type.slice('image/'.length).toUpperCase()} picture.`);
  return { type, bytes };
}

/** The file name an email attaches it as. */
export function screenshotFileName(type: ScreenshotType): string {
  return `screenshot.${type === 'image/jpeg' ? 'jpg' : type.slice('image/'.length)}`;
}

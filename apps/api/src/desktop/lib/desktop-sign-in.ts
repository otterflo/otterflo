// Desktop sign-in (contracts/desktop.md, "Signing in"): grant codes, PKCE S256 and the device
// name. Framework-free.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Grant codes work for 2 minutes. */
export const GRANT_TTL_SECONDS = 120;
/** Grant rows are kept a day, so a link that was used once is refused after that too. */
export const GRANT_KEEP_SECONDS = 24 * 60 * 60;

/** A PKCE S256 challenge: base64url of a SHA-256, without padding. */
export const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** A PKCE verifier (RFC 7636): 43 to 128 unreserved characters. */
export const VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
/** A grant code: 32 random bytes, base64url. */
export const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** At most this many characters in a device name. */
export const DEVICE_MAX_LENGTH = 64;

/**
 * Control characters, and the format characters that reorder or hide text (bidirectional
 * overrides and isolates, line and paragraph separators), which could make one device's name
 * read as another's.
 */
function unsafeInName(codePoint: number): boolean {
  return (
    codePoint < 0x20 ||
    (codePoint >= 0x7f && codePoint <= 0x9f) ||
    codePoint === 0x200e ||
    codePoint === 0x200f ||
    codePoint === 0x2028 ||
    codePoint === 0x2029 ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2066 && codePoint <= 0x2069)
  );
}

/**
 * The device name as it is kept and shown: trimmed, 1 to 64 characters, with no control or
 * reordering characters. `null` when it doesn't fit.
 */
export function normalizeDevice(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  const characters = [...name];
  if (characters.length < 1 || characters.length > DEVICE_MAX_LENGTH) return null;
  if (characters.some((character) => unsafeInName(character.codePointAt(0) ?? 0))) return null;
  return name;
}

/** A fresh grant code: 256 random bits. */
export function newGrantCode(): string {
  return randomBytes(32).toString('base64url');
}

/** What the database keeps of a code. */
export function hashGrantCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

/** The S256 challenge for a verifier. */
export function challengeFor(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

/** Whether `verifier` is well formed and hashes to `challenge`, compared in constant time. */
export function verifierMatches(verifier: string, challenge: string): boolean {
  if (!VERIFIER_PATTERN.test(verifier) || !CHALLENGE_PATTERN.test(challenge)) return false;
  const computed = Buffer.from(challengeFor(verifier), 'ascii');
  const expected = Buffer.from(challenge, 'ascii');
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

/** The app's version from its own user agent (`Otterflo/0.4.0 …`), if it sends one. */
export function appVersion(userAgent: string | undefined | null): string | null {
  const match = /^Otterflo\/([0-9A-Za-z][0-9A-Za-z.+-]{0,31})(?:\s|$)/.exec(userAgent ?? '');
  return match?.[1] ?? null;
}

/**
 * The user agent of a session made by desktop sign-in: `Otterflo/<version> (macOS; <device>)`.
 * Settings › Account › Devices names it from the session's device, not from this.
 */
export function desktopUserAgent(version: string | null, device: string): string {
  return `Otterflo/${version ?? 'unknown'} (macOS; ${device})`;
}

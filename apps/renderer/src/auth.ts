// Who may ask for a render: the API, with a short-lived HS256 token signed with a key derived from
// the service token, the way the storage service's download links derive theirs
// (contracts/access-token.md, "Download links"). The service token itself never travels: a
// captured header is good for one minute and for this service only.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { blake3 } from '@noble/hashes/blake3.js';

/**
 * The BLAKE3 `derive_key` context of the key calls are signed with. The API uses the same. It and
 * AUDIENCE keep the service's first name (design-renderer): they are on the wire (the context
 * makes the key, the audience is in every token), so changing either would make an API and a
 * renderer from different releases refuse each other.
 */
export const KEY_CONTEXT = 'otterflo-design-renderer 2026-11-25 render calls';
export const ISSUER = 'otterflo-api';
export const AUDIENCE = 'otterflo-design-renderer';
/** The longest a token may live, and the clock skew allowed. */
export const MAX_TTL_SECONDS = 120;
export const LEEWAY_SECONDS = 5;

/** The 32-byte key, BLAKE3 `derive_key(KEY_CONTEXT, serviceToken)`. */
export function deriveKey(serviceToken: string): Buffer {
  const encode = (text: string) => new TextEncoder().encode(text);
  return Buffer.from(blake3(encode(serviceToken), { context: encode(KEY_CONTEXT) }));
}

const base64url = (value: Buffer | string) => Buffer.from(value).toString('base64url');

/** A token for one call. The API mints these; tests do too. */
export function mintCallToken(key: Buffer, now = Math.floor(Date.now() / 1000), ttlSeconds = 60): string {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({ iss: ISSUER, aud: AUDIENCE, iat: now, exp: now + ttlSeconds }));
  const signature = createHmac('sha256', key).update(`${header}.${claims}`).digest('base64url');
  return `${header}.${claims}.${signature}`;
}

/** Why a token was refused, or null when it is good. */
export function checkCallToken(token: string, key: Buffer, now = Math.floor(Date.now() / 1000)): string | null {
  const parts = token.split('.');
  if (parts.length !== 3) return 'malformed';
  const [header, claims, signature] = parts as [string, string, string];
  const expected = createHmac('sha256', key).update(`${header}.${claims}`).digest();
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return 'bad signature';
  let head: { alg?: unknown };
  let body: { iss?: unknown; aud?: unknown; iat?: unknown; exp?: unknown };
  try {
    head = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    body = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'));
  } catch {
    return 'malformed';
  }
  if (head.alg !== 'HS256') return 'wrong algorithm';
  if (body.iss !== ISSUER || body.aud !== AUDIENCE) return 'wrong issuer or audience';
  if (typeof body.exp !== 'number' || typeof body.iat !== 'number') return 'no expiry';
  if (body.exp + LEEWAY_SECONDS < now) return 'expired';
  if (body.iat - LEEWAY_SECONDS > now || body.exp - body.iat > MAX_TTL_SECONDS) return 'lives too long';
  return null;
}

/** The bearer token of an Authorization header, or null. */
export function bearer(header: string | undefined): string | null {
  const match = /^Bearer ([A-Za-z0-9_\-.]{10,4096})$/.exec(header?.trim() ?? '');
  return match ? match[1]! : null;
}

// Webhook signatures (contracts/automations.md, "Webhook"): `Otterflo-Signature: t=<unix
// seconds>,v1=<hex>`, HMAC-SHA256 with the automation's secret over `<t>.<raw body>`. Framework-free.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'otterflo-signature';
/** How far `t` may be from the server's clock, either way. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;
export const SECRET_PREFIX = 'ofwh_';

/** A new webhook secret: the prefix and 32 random bytes, base64url (43 characters). */
export function newWebhookSecret(): string {
  return `${SECRET_PREFIX}${randomBytes(32).toString('base64url')}`;
}

/** A new hook id for the URL: unguessable, though the signature is what proves a sender. */
export function newHookId(): string {
  return `ofh_${randomBytes(18).toString('base64url')}`;
}

export function signatureOf(secret: string, timestamp: number | string, body: Buffer): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex');
}

/** The header a sender sends: `t=<seconds>,v1=<hex>`. */
export function signatureHeader(secret: string, body: Buffer, now: Date = new Date()): string {
  const t = Math.floor(now.getTime() / 1000);
  return `t=${t},v1=${signatureOf(secret, t, body)}`;
}

/** The parts of a signature header: its timestamp and every `v1`. Null when it isn't one. */
export function parseSignatureHeader(header: string | string[] | undefined): { t: number; v1: string[] } | null {
  const value = Array.isArray(header) ? header.join(',') : header;
  if (!value || value.length > 2_000) return null;
  let t: number | null = null;
  const v1: string[] = [];
  for (const part of value.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key === 't' && /^\d{1,12}$/.test(val)) t = Number(val);
    else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(val)) v1.push(val.toLowerCase());
  }
  return t !== null && v1.length ? { t, v1 } : null;
}

export type SignatureCheck = { ok: true; signature: string } | { ok: false };

/**
 * Whether a request's signature is right for this secret and body, and recent. Compares in
 * constant time. `signature` is the `v1` that matched, for the replay check.
 */
export function verifySignature(secret: string, header: string | string[] | undefined, body: Buffer, now: Date = new Date()): SignatureCheck {
  const parsed = parseSignatureHeader(header);
  if (!parsed) return { ok: false };
  if (Math.abs(Math.floor(now.getTime() / 1000) - parsed.t) > SIGNATURE_TOLERANCE_SECONDS) return { ok: false };
  const expected = Buffer.from(signatureOf(secret, parsed.t, body), 'hex');
  let match: string | null = null;
  // Every candidate is compared, so the time taken says nothing about which one matched.
  for (const candidate of parsed.v1) {
    const given = Buffer.from(candidate, 'hex');
    if (given.length === expected.length && timingSafeEqual(given, expected) && !match) match = candidate;
  }
  return match ? { ok: true, signature: match } : { ok: false };
}

// GitHub's webhook signature (contracts/github.md, "Webhooks"): `X-Hub-Signature-256:
// sha256=<hex>`, HMAC-SHA256 of the raw body with the App's webhook secret. Framework-free.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-hub-signature-256';

/** The header's value for `body`, as GitHub would send it. */
export function githubSignature(secret: string, body: Buffer): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** Whether `header` signs exactly `body` with `secret`. Constant time over the digest. */
export function verifyGithubSignature(secret: string, body: Buffer, header: string | string[] | undefined): boolean {
  const value = Array.isArray(header) ? header[0] : header;
  if (!secret || !value) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(value.trim());
  if (!match) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(match[1]!.toLowerCase(), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

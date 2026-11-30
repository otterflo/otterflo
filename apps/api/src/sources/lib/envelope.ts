// Source requests and the runner's replies travel through Redis sealed with AES-256-GCM, under a
// key derived from AGENTS_SERVICE_TOKEN (contracts/data-sources.md, "API to runner"). The runner
// does the same in apps/runner/src/sources/protocol.rs; each side's tests open the other's.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const SALT = Buffer.from('otterflo-sources');
const INFO = Buffer.from('otterflo/source-requests/v1');
const VERSION = 'v1';
const TAG_BYTES = 16;

export function deriveSourceKey(serviceToken: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(serviceToken, 'utf8'), SALT, INFO, 32));
}

export const requestAad = (id: string) => `request:${id}`;
export const replyAad = (id: string) => `reply:${id}`;

/** `v1.<nonce>.<ciphertext and tag>`, base64url without padding. */
export function seal(key: Buffer, aad: string, plaintext: Buffer): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return [VERSION, nonce.toString('base64url'), body.toString('base64url')].join('.');
}

/** Null when it was sealed with another key, for another id or direction, or was altered. */
export function open(key: Buffer, aad: string, sealed: string): Buffer | null {
  const parts = sealed.split('.');
  if (parts.length !== 3 || parts[0] !== VERSION) return null;
  try {
    const nonce = Buffer.from(parts[1]!, 'base64url');
    const body = Buffer.from(parts[2]!, 'base64url');
    if (nonce.length !== 12 || body.length < TAG_BYTES) return null;
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(body.subarray(body.length - TAG_BYTES));
    return Buffer.concat([decipher.update(body.subarray(0, body.length - TAG_BYTES)), decipher.final()]);
  } catch {
    return null;
  }
}

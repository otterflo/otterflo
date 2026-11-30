import { hkdfSync } from 'node:crypto';
import { openPrivateKey, sealPrivateKey } from '../../tokens/lib/key-crypto.js';

/**
 * Secrets' values are sealed like model provider keys (AES-256-GCM, tokens/lib/key-crypto.ts),
 * with their own key derived from BETTER_AUTH_SECRET, and the secret's id bound in as additional
 * data so a sealed value can't be moved to another row (contracts/secrets.md, "The secret").
 */
const SALT = Buffer.from('otterflo-api');
const INFO = Buffer.from('otterflo/secret-value/v1');

export function deriveSecretKek(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, INFO, 32));
}

export function sealSecretValue(value: string, kek: Buffer, secretId: string): string {
  return sealPrivateKey(Buffer.from(value, 'utf8'), kek, secretId);
}

/** Throws when the value was sealed with another secret, for another row, or was altered. */
export function openSecretValue(sealed: string, kek: Buffer, secretId: string): string {
  return openPrivateKey(sealed, kek, secretId).toString('utf8');
}

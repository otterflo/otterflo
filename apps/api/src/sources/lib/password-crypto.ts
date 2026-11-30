import { hkdfSync } from 'node:crypto';
import { openPrivateKey, sealPrivateKey } from '../../tokens/lib/key-crypto.js';

/**
 * Source passwords are sealed the way model provider keys are (model-providers/lib/provider-key-crypto.ts):
 * AES-256-GCM, with their own key derived from BETTER_AUTH_SECRET, and the source's id bound in as
 * additional data so a sealed password can't be moved to another row.
 */
const SALT = Buffer.from('otterflo-api');
const INFO = Buffer.from('otterflo/source-password/v1');

export function deriveSourcePasswordKek(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, INFO, 32));
}

export function sealSourcePassword(password: string, kek: Buffer, sourceId: string): string {
  return sealPrivateKey(Buffer.from(password, 'utf8'), kek, sourceId);
}

/** Throws when it was sealed with another secret or for another source. */
export function openSourcePassword(sealed: string, kek: Buffer, sourceId: string): string {
  return openPrivateKey(sealed, kek, sourceId).toString('utf8');
}

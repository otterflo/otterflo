import { hkdfSync } from 'node:crypto';
import { openPrivateKey, sealPrivateKey } from '../../tokens/lib/key-crypto.js';

/**
 * Model provider keys are sealed like the signing keys (AES-256-GCM, tokens/lib/key-crypto.ts), with
 * their own key derived from BETTER_AUTH_SECRET, and the provider's id bound in as additional
 * data so a sealed key can't be moved to another row.
 */
const SALT = Buffer.from('otterflo-api');
const INFO = Buffer.from('otterflo/model-provider-key/v1');

export function deriveProviderKeyKek(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, INFO, 32));
}

export function sealProviderKey(apiKey: string, kek: Buffer, providerId: string): string {
  return sealPrivateKey(Buffer.from(apiKey, 'utf8'), kek, providerId);
}

/** Throws when the key was sealed with another secret or for another provider. */
export function openProviderKey(sealed: string, kek: Buffer, providerId: string): string {
  return openPrivateKey(sealed, kek, providerId).toString('utf8');
}

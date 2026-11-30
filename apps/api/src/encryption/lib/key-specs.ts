// ENCRYPTION_KEYS as written (lib/keyring.ts says what the keys are for): parsed by the API's settings
// (config/lib/env.ts) and by `cli.js keys`. Framework-free, and free of the rest of the keyring, so the
// settings can use it.
import { randomBytes } from 'node:crypto';

export const ENCRYPTION_KEYS_ENV = 'ENCRYPTION_KEYS';

/** A key id: letters, digits, `_` and `-`, at most 40 characters. */
const KID = /^[A-Za-z0-9_-]{1,40}$/;
export const KEY_BYTES = 32;

/** A bad ENCRYPTION_KEYS: the message names the entry, never its value. */
export class EncryptionKeysError extends Error {}

/** One ENCRYPTION_KEYS entry as written: a key in the clear, or a KMS ciphertext to unwrap. */
export type KeySpec = { kid: string; key: Buffer } | { kid: string; kms: Buffer };

function base64Bytes(value: string): Buffer | null {
  const text = value.trim();
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) return null;
  return Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/**
 * ENCRYPTION_KEYS' entries, newest first. Unset or blank: none. Throws EncryptionKeysError on any bad
 * entry (never skips one): a missing or repeated kid, a key that isn't 32 bytes of base64, an empty
 * KMS ciphertext.
 */
export function parseEncryptionKeys(raw: string | undefined): KeySpec[] {
  if (raw === undefined || raw.trim() === '') return [];
  const specs: KeySpec[] = [];
  const seen = new Set<string>();
  raw.split(',').forEach((entry, index) => {
    const n = index + 1;
    const colon = entry.indexOf(':');
    if (colon < 0) throw new EncryptionKeysError(`${ENCRYPTION_KEYS_ENV} entry #${n}: expected kid:key`);
    const kid = entry.slice(0, colon).trim();
    const material = entry.slice(colon + 1).trim();
    if (!KID.test(kid)) throw new EncryptionKeysError(`${ENCRYPTION_KEYS_ENV} entry #${n}: the kid must be 1 to 40 letters, digits, _ or -`);
    if (seen.has(kid)) throw new EncryptionKeysError(`${ENCRYPTION_KEYS_ENV} entry #${n} (${kid}): the kid is used twice`);
    seen.add(kid);
    if (material.startsWith('kms:')) {
      const blob = base64Bytes(material.slice(4));
      if (!blob || blob.length === 0) throw new EncryptionKeysError(`${ENCRYPTION_KEYS_ENV} entry #${n} (${kid}): kms: must be followed by base64 KMS ciphertext`);
      specs.push({ kid, kms: blob });
      return;
    }
    const key = base64Bytes(material);
    if (!key || key.length !== KEY_BYTES) throw new EncryptionKeysError(`${ENCRYPTION_KEYS_ENV} entry #${n} (${kid}): the key must be ${KEY_BYTES} random bytes in base64`);
    specs.push({ kid, key });
  });
  return specs;
}

/** A new entry for ENCRYPTION_KEYS: `<kid>:<32 random bytes, base64>`. */
export function newKeyEntry(kid: string, random: (n: number) => Buffer = randomBytes): string {
  if (!KID.test(kid)) throw new EncryptionKeysError('The kid must be 1 to 40 letters, digits, _ or -');
  return `${kid}:${random(KEY_BYTES).toString('base64')}`;
}

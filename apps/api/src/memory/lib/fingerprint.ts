// A fact's fingerprint (contracts/memory.md, "The index"): its normalized text hashed with a key,
// so tombstones and declined suggestions never keep text. Framework-free.
import { createHmac } from 'node:crypto';

/**
 * The text as facts compare: NFC, lower case, punctuation taken out, repeated spaces made one,
 * trimmed. "Launch day is December 29, 2026." and "launch day is december 29 2026" are the same.
 */
export function normalizeFact(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** The hex HMAC-SHA-256 of the normalized text under `key`. */
export function fingerprint(text: string, key: Buffer): string {
  return createHmac('sha256', key).update(normalizeFact(text), 'utf8').digest('hex');
}

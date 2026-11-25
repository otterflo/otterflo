// Cached binding results (contracts/design.md, "Caching"): per source, query and the asker's
// levels, until the binding's refresh interval passes. Rows are workspace data and Redis keeps an
// append-only file on disk, so each entry is sealed (AES-256-GCM, a key derived from
// BETTER_AUTH_SECRET) with its own cache key as additional data, as the runner's replies are
// sealed with theirs. Framework-free.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import type { BindingRefresh } from '@otterflo/design';

const SALT = Buffer.from('otterflo-api');
const INFO = Buffer.from('otterflo/design-data-cache/v1');

/** How long a result is kept, by the binding's refresh interval. `manual` keeps it until a refresh, at most 30 days. */
export const KEEP_SECONDS: Record<BindingRefresh, number> = {
  hourly: 60 * 60,
  daily: 24 * 60 * 60,
  manual: 30 * 24 * 60 * 60,
};

/** A refresh runs the query again at most once a minute per binding and audience. */
export const REFRESH_EVERY_SECONDS = 60;

export function deriveCacheKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), SALT, INFO, 32));
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 40);

/** The cache key: the source, a hash of the query and row cap, and the level set it runs with. */
export function resultKey(sourceId: string, sql: string, maxRows: number, levelsId: string): string {
  return `otterflo:design-data:${sourceId}:${sha(`${maxRows}\n${sql}`)}:${levelsId}`;
}

/** The refresh limit's key: one design's binding, as one level set. */
export function refreshKey(designNodeId: string, bindingId: string, levelsId: string): string {
  return `otterflo:design-data-refresh:${designNodeId}:${bindingId}:${levelsId}`;
}

/** `v1.<nonce>.<ciphertext and tag>`, base64url. */
export function seal(value: unknown, key: Buffer, aad: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return `v1.${nonce.toString('base64url')}.${body.toString('base64url')}`;
}

/** The value, or null when it doesn't open (another secret, another key, or tampered). */
export function open<T>(sealed: string, key: Buffer, aad: string): T | null {
  const [version, nonce, body] = sealed.split('.');
  if (version !== 'v1' || !nonce || !body) return null;
  try {
    const bytes = Buffer.from(body, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64url'));
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    const text = Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - 16)), decipher.final()]).toString('utf8');
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

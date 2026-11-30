// The search cursor: where the last page ended, in the results' order (rank, then the most
// recently changed, then a stable key, all descending). Opaque to clients. Framework-free.

export interface SearchCursor {
  /** The rank as Postgres printed it, so it reads back as the same `real`. */
  rank: string;
  /** `updated_at` as Postgres printed it, to the microsecond. */
  updatedAt: string;
  key: string;
}

const RANK = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}:\d{2}|Z)$/;
const KEY = /^[nc]:[0-9a-f-]{36}$/i;

export function encodeCursor(cursor: SearchCursor): string {
  return Buffer.from(JSON.stringify([cursor.rank, cursor.updatedAt, cursor.key])).toString('base64url');
}

/** The cursor, or null when it isn't one this API made. */
export function decodeCursor(value: string): SearchCursor | null {
  if (value.length > 300) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 3) return null;
    const [rank, updatedAt, key] = parsed as unknown[];
    if (typeof rank !== 'string' || !RANK.test(rank)) return null;
    if (typeof updatedAt !== 'string' || !TIMESTAMP.test(updatedAt)) return null;
    if (typeof key !== 'string' || !KEY.test(key)) return null;
    return { rank, updatedAt, key };
  } catch {
    return null;
  }
}

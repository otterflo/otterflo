import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '../cursor.js';

describe('search cursors', () => {
  it('round-trips, and refuses what this API did not make', () => {
    const cursor = { rank: '0.0607927', updatedAt: '2026-11-21T12:00:00.123456+00:00', key: 'n:4f0e2a77-0000-4000-8000-000000000000' };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    for (const bad of ['', 'not-base64!', Buffer.from('[1,2,3]').toString('base64url'), encodeCursor({ ...cursor, key: "n:x' OR 1=1" })]) {
      expect(decodeCursor(bad)).toBeNull();
    }
    expect(decodeCursor(encodeCursor({ ...cursor, rank: '1e-20' }))).not.toBeNull();
  });
});

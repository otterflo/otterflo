import { describe, expect, it } from 'vitest';
import { deriveCacheKey, KEEP_SECONDS, open, refreshKey, resultKey, seal } from '../result-cache.js';

const key = deriveCacheKey('e2e-secret-e2e-secret-e2e-secret-e2e-secret');

describe('the design data cache', () => {
  it('keys results by source, query, row cap and level set', () => {
    const one = resultKey('src-1', 'select 1', 200, 'levels-a');
    expect(one).toMatch(/^otterflo:design-data:src-1:[0-9a-f]{40}:levels-a$/);
    expect(resultKey('src-1', 'select 1', 200, 'levels-a')).toBe(one);
    expect(resultKey('src-1', 'select 2', 200, 'levels-a')).not.toBe(one);
    expect(resultKey('src-1', 'select 1', 100, 'levels-a')).not.toBe(one);
    expect(resultKey('src-1', 'select 1', 200, 'levels-b')).not.toBe(one);
    expect(refreshKey('design-1', 'rv7k2m', 'levels-a')).toBe('otterflo:design-data-refresh:design-1:rv7k2m:levels-a');
  });

  it('keeps results for their refresh interval', () => {
    expect(KEEP_SECONDS).toEqual({ hourly: 3600, daily: 86_400, manual: 30 * 86_400 });
  });

  it('seals values, so Redis never holds rows in the clear, and opens them only under their own key', () => {
    const value = { rows: [{ email: 'kendall.reed@acme.example' }] };
    const sealed = seal(value, key, 'k1');
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('kendall');
    expect(open(sealed, key, 'k1')).toEqual(value);
    // Moved to another key, sealed under another secret, or tampered with: it doesn't open.
    expect(open(sealed, key, 'k2')).toBeNull();
    expect(open(sealed, deriveCacheKey('another-secret-another-secret-another'), 'k1')).toBeNull();
    expect(open(`${sealed.slice(0, -4)}AAAA`, key, 'k1')).toBeNull();
    expect(open('garbage', key, 'k1')).toBeNull();
  });
});

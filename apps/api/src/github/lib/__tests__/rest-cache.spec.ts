import { describe, expect, it } from 'vitest';
import { clockUtc, RateLimits, RATE_LIMIT_FLOOR, RestCache, SPARE_CALLS_FLOOR } from '../rest-cache.js';

const headers = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

describe("what the direct provider keeps of GitHub's answers", () => {
  it('keeps answers fresh for a while, then stale until GitHub says they changed', () => {
    let now = 1_000;
    const cache = new RestCache(10_000, () => now);
    cache.set('a', '"etag-1"', '{"x":1}', 15_000);
    expect(cache.fresh('a')?.body).toBe('{"x":1}');
    now += 15_001;
    expect(cache.fresh('a')).toBeUndefined();
    expect(cache.get('a')?.etag).toBe('"etag-1"');
    cache.renew('a', 15_000);
    expect(cache.fresh('a')).toBeDefined();
    cache.forget('a');
    expect(cache.get('a')).toBeUndefined();
  });

  it('drops the least recently used answers past its budget', () => {
    const cache = new RestCache(30);
    cache.set('a', null, '1234567890', 60_000);
    cache.set('b', null, '1234567890', 60_000);
    cache.get('a');
    cache.set('c', null, '1234567890', 60_000);
    expect(cache.get('a')).toBeDefined();
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBeDefined();
    expect(cache.size).toBeLessThanOrEqual(30);
    // An answer bigger than the budget is never kept.
    cache.set('huge', null, 'x'.repeat(100), 60_000);
    expect(cache.get('huge')).toBeUndefined();
  });

  it("holds reads back while an installation's rate limit is low or GitHub refused for it", () => {
    let now = 1_700_000_000_000;
    const limits = new RateLimits(() => now);
    const reset = String(Math.floor(now / 1000) + 600);
    limits.note('77', 200, headers({ 'x-ratelimit-remaining': '4000', 'x-ratelimit-reset': reset }));
    expect(limits.heldUntil('77')).toBeNull();
    // What nobody waits for stops long before what people open.
    limits.note('77', 200, headers({ 'x-ratelimit-remaining': String(SPARE_CALLS_FLOOR - 1), 'x-ratelimit-reset': reset }));
    expect(limits.heldUntil('77')).toBeNull();
    expect(limits.heldUntil('77', SPARE_CALLS_FLOOR)).toBe(Number(reset) * 1000);
    limits.note('77', 200, headers({ 'x-ratelimit-remaining': String(RATE_LIMIT_FLOOR - 1), 'x-ratelimit-reset': reset }));
    expect(limits.heldUntil('77')).toBe(Number(reset) * 1000);
    expect(limits.heldUntil('78')).toBeNull();
    now = Number(reset) * 1000 + 1;
    expect(limits.heldUntil('77')).toBeNull();
    // A refusal with retry-after holds for that long.
    expect(RateLimits.refused(429, headers({}))).toBe(true);
    expect(RateLimits.refused(403, headers({ 'x-ratelimit-remaining': '0' }))).toBe(true);
    expect(RateLimits.refused(403, headers({}))).toBe(false);
    limits.note('79', 429, headers({ 'retry-after': '30' }));
    expect(limits.heldUntil('79')).toBe(now + 30_000);
    expect(clockUtc(Date.UTC(2026, 10, 27, 14, 5))).toBe('14:05 UTC');
  });
});

import { describe, expect, it } from 'vitest';
import { AUTH_RATE_PREFIX, redisRateLimitStorage } from '../auth-rate-limit.js';

/** A Redis that runs the script's fixed window in memory, or fails while `down`. */
function fakeRedis() {
  const counts = new Map<string, { count: number; endsAt: number }>();
  const state = { down: false, keys: [] as string[] };
  const redis = {
    eval: async (_script: string, _keys: number, key: string, windowMs: string) => {
      if (state.down) throw new Error('connect ECONNREFUSED');
      state.keys.push(key);
      const now = Date.now();
      const entry = counts.get(key);
      const live = entry && entry.endsAt > now ? entry : { count: 0, endsAt: now + Number(windowMs) };
      live.count += 1;
      counts.set(key, live);
      return [live.count, live.endsAt - now];
    },
  };
  return { redis, state };
}

describe("Better Auth's rate limits in Redis", () => {
  it('counts each key in Redis and refuses past the rule, saying how long to wait', async () => {
    const { redis, state } = fakeRedis();
    const storage = redisRateLimitStorage(redis);
    const rule = { window: 60, max: 3 };
    for (let i = 0; i < 3; i++) expect(await storage.consume('127.0.0.1|/email-otp/send-verification-otp', rule)).toEqual({ allowed: true, retryAfter: null });
    const refused = await storage.consume('127.0.0.1|/email-otp/send-verification-otp', rule);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfter).toBeGreaterThan(55);
    expect(refused.retryAfter).toBeLessThanOrEqual(60);
    // Another address has its own count.
    expect((await storage.consume('10.0.0.9|/email-otp/send-verification-otp', rule)).allowed).toBe(true);
    expect(state.keys.every((key) => key.startsWith(AUTH_RATE_PREFIX))).toBe(true);
  });

  it('goes on counting in this process while Redis is away, and warns once', async () => {
    const { redis, state } = fakeRedis();
    const warnings: string[] = [];
    const storage = redisRateLimitStorage(redis, (message) => warnings.push(message));
    state.down = true;
    const rule = { window: 10, max: 2 };
    expect((await storage.consume('ip|/sign-in/email', rule)).allowed).toBe(true);
    expect((await storage.consume('ip|/sign-in/email', rule)).allowed).toBe(true);
    expect(await storage.consume('ip|/sign-in/email', rule)).toEqual({ allowed: false, retryAfter: expect.any(Number) });
    expect(warnings).toHaveLength(1);
    state.down = false;
    expect((await storage.consume('ip|/sign-in/email', rule)).allowed).toBe(true);
  });
});

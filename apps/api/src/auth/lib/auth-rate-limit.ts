// Better Auth's rate limits (sign-in, sign-up, email codes, password resets) counted in Redis, so
// every API instance shares them (contracts/product-api.md, "Rate limits"). Without it Better Auth
// counts in each process's memory, and two instances let through twice as many. Framework-free.
import type { BetterAuthRateLimitStorage } from 'better-auth';

/** What the storage needs of an ioredis client: running a script. */
export interface ScriptRunner {
  eval(script: string, numkeys: number, ...args: string[]): Promise<unknown>;
}

/** Redis keys, one per client address and route as Better Auth makes them. */
export const AUTH_RATE_PREFIX = 'otterflo:auth-rate:';

/** Entries the stand-in keeps at most while Redis is away. */
const FALLBACK_MAX_ENTRIES = 10_000;

/**
 * One request against `key`: the count goes up, and a new count's window starts with it. Answers
 * the count and the milliseconds the window has left.
 */
const CONSUME = `
local count = redis.call('INCR', KEYS[1])
local left = redis.call('PTTL', KEYS[1])
if left < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  left = tonumber(ARGV[1])
end
return { count, left }
`;

type Rule = { window: number; max: number };
type Decision = { allowed: boolean; retryAfter: number | null };

function decide(count: number, leftMs: number, rule: Rule): Decision {
  return count <= rule.max ? { allowed: true, retryAfter: null } : { allowed: false, retryAfter: Math.max(1, Math.ceil(leftMs / 1000)) };
}

/**
 * Fixed windows in Redis, each starting with its first request (`window` seconds, `max` requests).
 * While Redis is away the counts go on in this process's memory, so the limits still hold on each
 * instance alone; they never stop counting.
 */
export function redisRateLimitStorage(redis: ScriptRunner, log: (message: string) => void = () => undefined): BetterAuthRateLimitStorage {
  const fallback = new Map<string, { count: number; endsAt: number }>();
  let warned = false;

  const inMemory = (key: string, rule: Rule): Decision => {
    const now = Date.now();
    if (fallback.size > FALLBACK_MAX_ENTRIES) {
      for (const [entry, value] of fallback) if (value.endsAt <= now) fallback.delete(entry);
      if (fallback.size > FALLBACK_MAX_ENTRIES) fallback.clear();
    }
    const current = fallback.get(key);
    const entry = current && current.endsAt > now ? current : { count: 0, endsAt: now + rule.window * 1000 };
    entry.count += 1;
    fallback.set(key, entry);
    return decide(entry.count, entry.endsAt - now, rule);
  };

  return {
    async consume(key, rule) {
      try {
        const [count, leftMs] = (await redis.eval(CONSUME, 1, `${AUTH_RATE_PREFIX}${key}`, String(rule.window * 1000))) as [number, number];
        warned = false;
        return decide(Number(count), Number(leftMs), rule);
      } catch (error) {
        if (!warned) log(`Sign-in limits are counted in this process while Redis is away: ${error instanceof Error ? error.message : String(error)}`);
        warned = true;
        return inMemory(key, rule);
      }
    },
  };
}

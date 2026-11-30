import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../../redis/services/redis.service.js';
import { clientKey } from '../../common/lib/client-address.js';

/** Lookups per client address per window, and per account (or email address, signed out). */
export const LOOKUP_LIMITS = {
  ip: { max: 10, windowMs: 10 * 60_000 },
  who: { max: 10, windowMs: 60 * 60_000 },
} as const;

export interface LookupRateDecision {
  allowed: boolean;
  /** Seconds until the fullest window ends, for `Retry-After`. */
  retryAfterSeconds: number;
}

/**
 * The company lookup's budget (contracts/onboarding.md, "Company lookup"), counted in Redis so every
 * API instance shares it. Each window starts with its first lookup. While Redis is away, lookups
 * are refused: the lookup fetches pages a person names, so it never goes on uncounted.
 */
@Injectable()
export class LookupRateLimitService {
  private readonly logger = new Logger(LookupRateLimitService.name);

  constructor(private readonly redis: RedisService) {}

  /** Counts one lookup for the address and for the account; refuses once either is over. */
  async take(ip: string | undefined, who: string): Promise<LookupRateDecision | null> {
    try {
      const [byIp, byWho] = await Promise.all([
        this.count(`otterflo:onboarding:lookups:ip:${clientKey(ip)}`, LOOKUP_LIMITS.ip.windowMs),
        this.count(`otterflo:onboarding:lookups:who:${who.toLowerCase()}`, LOOKUP_LIMITS.who.windowMs),
      ]);
      const over = [
        byIp.count > LOOKUP_LIMITS.ip.max ? byIp.leftMs : 0,
        byWho.count > LOOKUP_LIMITS.who.max ? byWho.leftMs : 0,
      ];
      const wait = Math.max(...over);
      return { allowed: wait === 0, retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
    } catch (error) {
      this.logger.warn(`Could not count a company lookup: ${String(error)}`);
      return null;
    }
  }

  private async count(key: string, windowMs: number): Promise<{ count: number; leftMs: number }> {
    const results = await this.redis.client.multi().set(key, 0, 'PX', windowMs, 'NX').incr(key).pttl(key).exec();
    const count = Number(results?.[1]?.[1] ?? 0);
    const left = Number(results?.[2]?.[1] ?? windowMs);
    return { count, leftMs: left > 0 ? left : windowMs };
  }
}

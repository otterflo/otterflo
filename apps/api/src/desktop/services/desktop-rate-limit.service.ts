import { Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../common/lib/errors.js';
import { clientKey } from '../../common/lib/client-address.js';
import { RedisService } from '../../redis/services/redis.service.js';

/**
 * Desktop sign-in's limits, like Better Auth's on its sign-in routes: 3 requests every 10
 * seconds from one client address, for each route. Counted in Redis, so every API instance
 * shares them, in development too.
 */
export const DESKTOP_RATE_LIMIT = { windowSeconds: 10, max: 3 } as const;

export type DesktopRoute = 'grants' | 'token';

/** 429 `rate_limited`, with the seconds to wait for `Retry-After`. */
export class DesktopRateLimited extends AppError {
  constructor(readonly retryAfterSeconds: number) {
    super('rate_limited', `Too many sign-in attempts. Try again in ${retryAfterSeconds} seconds.`, 429);
  }
}

@Injectable()
export class DesktopRateLimitService {
  private readonly logger = new Logger(DesktopRateLimitService.name);

  constructor(private readonly redis: RedisService) {}

  /** Counts one request from `client` (its address) to `route`; throws DesktopRateLimited past the limit. */
  async hit(route: DesktopRoute, client: string, now = Date.now()): Promise<void> {
    const { windowSeconds, max } = DESKTOP_RATE_LIMIT;
    const windowMs = windowSeconds * 1000;
    const window = Math.floor(now / windowMs);
    const key = `otterflo:desktop-sign-in:${route}:${clientKey(client)}:${window}`;
    let count: number;
    try {
      const results = await this.redis.client.multi().incr(key).pexpire(key, windowMs).exec();
      count = Number(results?.[0]?.[1] ?? 0);
    } catch (error) {
      // As for runs' budgets: sign-in carries on uncounted rather than stop while Redis is away.
      this.logger.warn(`Could not count a desktop sign-in request: ${String(error)}`);
      return;
    }
    if (count > max) throw new DesktopRateLimited(Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1000)));
  }
}

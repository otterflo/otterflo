import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../../redis/services/redis.service.js';
import { clientKey } from '../../common/lib/client-address.js';

/** Previews one address may ask for per window. A person opening their link needs a few. */
export const PREVIEW_RATE_LIMIT = 30;
const WINDOW_MS = 60_000;

/** Requests an address made in its current window, which starts with its first request. */
const rateKey = (ip: string) => `otterflo:invite-preview:rate:${clientKey(ip)}`;

export interface RateDecision {
  allowed: boolean;
  /** Seconds until the window ends, for `Retry-After`. */
  retryAfterSeconds: number;
}

/**
 * The public invite preview's budget: PREVIEW_RATE_LIMIT requests a minute per client address
 * (as Express resolves it with TRUST_PROXY), counted in Redis so every API instance shares it.
 * While Redis is away, previews go on rather than fail.
 */
@Injectable()
export class PreviewRateLimitService {
  private readonly logger = new Logger(PreviewRateLimitService.name);

  constructor(private readonly redis: RedisService) {}

  async take(ip: string | undefined): Promise<RateDecision> {
    const key = rateKey(ip || 'unknown');
    try {
      const results = await this.redis.client.multi().set(key, 0, 'PX', WINDOW_MS, 'NX').incr(key).pttl(key).exec();
      const count = Number(results?.[1]?.[1] ?? 0);
      const left = Number(results?.[2]?.[1] ?? WINDOW_MS);
      return { allowed: count <= PREVIEW_RATE_LIMIT, retryAfterSeconds: Math.max(1, Math.ceil((left > 0 ? left : WINDOW_MS) / 1000)) };
    } catch (error) {
      this.logger.warn(`Could not count an invite preview request: ${String(error)}`);
      return { allowed: true, retryAfterSeconds: 0 };
    }
  }
}

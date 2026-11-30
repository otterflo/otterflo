import { Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { ADDRESS_LOOKUP_WINDOW_MS, ADDRESS_LOOKUPS_PER_MINUTE } from '../lib/join-requests.js';

/** 429 with the seconds to wait, which the controllers send as `Retry-After`. */
export class AddressRateLimited extends AppError {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super('rate_limited', message, 429);
  }
}

/** Lookups a person made in their current window, which starts with their first one. */
const rateKey = (userId: string) => `otterflo:workspace-addresses:rate:${userId.toLowerCase()}`;

/**
 * The budget that checks and resolves of addresses share (contracts/product-api.md, "Workspace
 * addresses"): 60 a minute per person, counted in Redis so every API instance shares it. It keeps
 * anyone from walking the slugs to learn which exist. While Redis is away, lookups go on rather
 * than fail: an address says only that a workspace exists, and opening one checks membership.
 */
@Injectable()
export class AddressRateLimitService {
  private readonly logger = new Logger(AddressRateLimitService.name);

  constructor(private readonly redis: RedisService) {}

  /** Counts one lookup for the person; throws AddressRateLimited once they are over. */
  async take(userId: string): Promise<void> {
    const key = rateKey(userId);
    let count: number;
    let leftMs: number;
    try {
      const results = await this.redis.client.multi().set(key, 0, 'PX', ADDRESS_LOOKUP_WINDOW_MS, 'NX').incr(key).pttl(key).exec();
      count = Number(results?.[1]?.[1] ?? 0);
      const left = Number(results?.[2]?.[1] ?? ADDRESS_LOOKUP_WINDOW_MS);
      leftMs = left > 0 ? left : ADDRESS_LOOKUP_WINDOW_MS;
    } catch (error) {
      this.logger.warn(`Could not count a workspace address lookup: ${String(error)}`);
      return;
    }
    if (count > ADDRESS_LOOKUPS_PER_MINUTE) {
      throw new AddressRateLimited('Too many workspace address lookups. Try again in a minute.', Math.max(1, Math.ceil(leftMs / 1000)));
    }
  }
}

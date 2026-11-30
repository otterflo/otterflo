import { Injectable, Logger } from '@nestjs/common';
import type { BindingRefresh } from '@otterflo/design';
import { Keyring } from '../../encryption/lib/keyring.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { KEEP_SECONDS, open, REFRESH_EVERY_SECONDS, refreshKey, seal } from '../lib/result-cache.js';

/** A binding's result as cached: what the query answered, already masked for the level set in its key. */
export interface CachedResult {
  status: 'ok' | 'masked';
  columns: Array<{ name: string; access: 'visible' | 'masked' }>;
  rows: Array<Record<string, unknown>>;
  refreshedAt: string;
  ms: number;
}

/**
 * Binding results in Redis (contracts/design.md, "Caching"), sealed. A Redis that is down costs
 * the cache, never the answer: reads miss and writes are skipped.
 */
@Injectable()
export class BindingCacheService {
  private readonly logger = new Logger(BindingCacheService.name);
  private readonly key: Buffer;

  constructor(
    private readonly redis: RedisService,
    keyring: Keyring,
  ) {
    // A cache: what an older key sealed reads as a miss after a rotation, and is made again.
    this.key = keyring.current('design-data-cache');
  }

  async get(cacheKey: string): Promise<CachedResult | null> {
    try {
      const sealed = await this.redis.client.get(cacheKey);
      return sealed ? open<CachedResult>(sealed, this.key, cacheKey) : null;
    } catch (error) {
      this.logger.warn(`Design data cache unavailable: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  async set(cacheKey: string, value: CachedResult, refresh: BindingRefresh): Promise<void> {
    try {
      await this.redis.client.set(cacheKey, seal(value, this.key, cacheKey), 'EX', KEEP_SECONDS[refresh] ?? KEEP_SECONDS.manual);
    } catch (error) {
      this.logger.warn(`Design data cache unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Whether a refresh may run the query again now: once a minute per binding and level set. */
  async mayRefresh(designNodeId: string, bindingId: string, levelsId: string): Promise<boolean> {
    try {
      const set = await this.redis.client.set(refreshKey(designNodeId, bindingId, levelsId), '1', 'EX', REFRESH_EVERY_SECONDS, 'NX');
      return set === 'OK';
    } catch {
      // Without Redis there is no cache to refresh past: the query runs.
      return true;
    }
  }
}

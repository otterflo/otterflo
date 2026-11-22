import { Global, Injectable, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { InjectEnv } from '../config/config.module.js';
import type { Env } from '../config/env.js';

/**
 * The shared Redis connection (MCP sessions). Blocking readers, such as the change-event
 * consumer, open their own with `duplicate()`.
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;

  constructor(@InjectEnv() env: Env) {
    this.client = new Redis(env.REDIS_URL, {
      // Fail commands quickly while Redis is down instead of queueing them forever.
      maxRetriesPerRequest: 2,
      lazyConnect: false,
    });
    this.client.on('error', (error) => this.logger.warn(`Redis: ${error.message}`));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.quit().catch(() => this.client.disconnect());
  }
}

@Global()
@Module({
  providers: [RedisService],
  exports: [RedisService],
})
export class RedisModule {}

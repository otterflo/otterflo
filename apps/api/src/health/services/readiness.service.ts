import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { knownMigrations, pendingMigrations } from '../../database/lib/migration-state.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { ReadinessDto, ReadinessCheck } from '../dto/health.dto.js';

/** Each check gives up after this long: a hung dependency is a failing one. */
export const CHECK_TIMEOUT_MS = 2_000;
/** Answers this recent are reused, so a load balancer polling often costs one round of checks. */
const REUSE_MS = 1_000;

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * `/ready` (docs/development.md, "Health and readiness"): whether this instance can serve, for
 * blue/green deploys: Postgres answers with every migration of this build applied, Better Auth's
 * schema check passes (it refuses every sign-in while a table is missing, and remembers it), Redis
 * answers, and the storage service answers. Failures are logged here, never sent: the route is public.
 */
@Injectable()
export class ReadinessService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReadinessService.name);
  private last: { at: number; answer: Promise<ReadinessDto> } | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly redis: RedisService,
    @InjectEnv() private readonly env: Env,
  ) {}

  /** Reads this build's migrations at start, so the first check doesn't wait on the folder. */
  onApplicationBootstrap(): void {
    void knownMigrations().catch((error: unknown) => this.logger.warn(`This build's migrations can't be listed: ${String(error)}`));
  }

  check(): Promise<ReadinessDto> {
    if (this.last && Date.now() - this.last.at < REUSE_MS) return this.last.answer;
    const answer = this.run();
    this.last = { at: Date.now(), answer };
    return answer;
  }

  private async run(): Promise<ReadinessDto> {
    let pending = 0;
    const [database, migrations, auth, redis, storage] = await Promise.all([
      this.probe('database', async () => {
        await this.dataSource.query('SELECT 1');
      }),
      this.probe('migrations', async () => {
        const missing = await pendingMigrations((sql) => this.dataSource.query(sql));
        pending = missing.length;
        if (missing.length) throw new Error(`${missing.length} migration(s) not applied, the first ${missing[0]}`);
      }),
      this.probe('auth', async () => {
        // Any Better Auth call waits for its schema check first, and fails while it fails.
        await this.auth.api.getSession({ headers: new Headers() });
      }),
      this.probe('redis', async () => {
        if ((await this.redis.client.ping()) !== 'PONG') throw new Error('PING had another answer');
      }),
      this.probe('storage', async () => {
        const res = await fetch(`${this.env.STORAGE_INTERNAL_URL}/health`, { signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
        await res.body?.cancel();
        if (!res.ok) throw new Error(`/health answered ${res.status}`);
      }),
    ]);
    const checks = { database, migrations, auth, redis, storage };
    const ready = Object.values(checks).every((value) => value === 'ok');
    return { status: ready ? 'ready' : 'not_ready', checks, pendingMigrations: pending };
  }

  private async probe(name: string, check: () => Promise<void>): Promise<ReadinessCheck> {
    try {
      await within(check(), CHECK_TIMEOUT_MS);
      return 'ok';
    } catch (error) {
      this.logger.warn(`Not ready: ${name}: ${error instanceof Error ? error.message : String(error)}`);
      return 'failing';
    }
  }
}

import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, unavailable } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { deriveSourceKey, open, replyAad, requestAad, seal } from '../lib/envelope.js';

/** API → runners (consumer group `runner`): `id` and `sealed`. */
export const SOURCE_REQUESTS_STREAM = 'otterflo:source-requests';
/** runner → API: the list a request's reply lands on. */
export const sourceReplyKey = (id: string) => `otterflo:source-replies:${id}`;
/** The stream is cut to about this many requests (they expire in seconds). */
const MAX_STREAM_LENGTH = 10_000;

export type RunnerErrorCode = 'rejected' | 'query_failed' | 'unreachable' | 'timeout' | 'internal';

export interface RunnerError {
  code: RunnerErrorCode;
  message: string;
  sqlstate?: string;
}

export type RunnerReply<T> = { ok: true; result: T } | { ok: false; error: RunnerError };

/** What the runner needs about a source: where it is, with its password. Never log it. */
export interface SourceSpec {
  id: string;
  workspaceId: string;
  kind: string;
  connection: { host: string; port: number; database: string; user: string; password: string | null; sslMode: string };
  schemas: string[];
  enforcement: string;
}

export interface SourceRequest {
  op: 'test' | 'introspect' | 'query';
  source: SourceSpec;
  roles?: string[];
  query?: unknown;
}

/**
 * Sends source requests to the runners and waits for their replies (contracts/data-sources.md,
 * "API to runner"). Both are sealed with a key derived from AGENTS_SERVICE_TOKEN, so the
 * password a request carries and the rows a reply carries never sit in Redis in the clear. The
 * API never connects to a runner: runners read the stream.
 */
@Injectable()
export class SourceRunnerService {
  private readonly logger = new Logger(SourceRunnerService.name);
  private readonly key: Buffer | null;

  constructor(
    private readonly redis: RedisService,
    @InjectEnv() env: Env,
  ) {
    this.key = env.AGENTS_SERVICE_TOKEN ? deriveSourceKey(env.AGENTS_SERVICE_TOKEN) : null;
  }

  /** Sends a request and waits up to `waitMs` for its reply. 503 when no runner answers in time. */
  async request<T>(request: SourceRequest, waitMs: number, sourceName: string): Promise<RunnerReply<T>> {
    if (!this.key) throw unavailable('Data sources need a runner: set AGENTS_SERVICE_TOKEN in the API and the runner.');
    const id = randomUUID();
    const body = { id, expiresAt: new Date(Date.now() + waitMs).toISOString(), ...request };
    const sealed = seal(this.key, requestAad(id), Buffer.from(JSON.stringify(body), 'utf8'));
    // A connection of its own: BLPOP holds it while it waits.
    const waiter = this.redis.client.duplicate({ maxRetriesPerRequest: 1 });
    try {
      await this.redis.client.xadd(SOURCE_REQUESTS_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'id', id, 'sealed', sealed);
      const reply = await waiter.blpop(sourceReplyKey(id), Math.max(1, Math.ceil(waitMs / 1000)));
      if (!reply) throw unavailable(`No runner answered for ${sourceName}. Try again shortly.`);
      const opened = open(this.key, replyAad(id), reply[1]);
      if (!opened) {
        this.logger.warn(`Source request ${id}: its reply can't be opened (does the runner have this API's AGENTS_SERVICE_TOKEN?)`);
        throw unavailable(`The runner's answer for ${sourceName} can't be read. Try again shortly.`);
      }
      return JSON.parse(opened.toString('utf8')) as RunnerReply<T>;
    } catch (error) {
      if (error instanceof AppError) throw error;
      // Redis is down, or the reply isn't JSON.
      this.logger.warn(`Source request ${id}: ${error instanceof Error ? error.message : String(error)}`);
      throw unavailable(`The runners can't be reached right now, so ${sourceName} can't be read. Try again shortly.`);
    } finally {
      waiter.disconnect();
    }
  }
}

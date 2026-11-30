import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, invalid, notFound } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { deriveSourceKey, open, seal } from '../../sources/lib/envelope.js';
import {
  GIT_READERS,
  GIT_REQUESTS_STREAM,
  gitReplyAad,
  gitReplyKey,
  gitRequestAad,
  type MirrorReply,
  type MirrorRequest,
  mirrorFreshKey,
  READ_LIMITS,
} from '../lib/git-reads.js';

/** The stream is cut to about this many requests (they expire in seconds). */
const MAX_STREAM_LENGTH = 10_000;

/**
 * Asks the server runners to read a repo from their mirror (contracts/github.md, "Mirror reads"),
 * over Redis, sealed as source requests are: the API never connects to a runner. `read` answers
 * null whenever no mirror did (no runner reading, none with a mirror ready, no answer in time), so
 * the caller goes to the provider's REST calls.
 */
@Injectable()
export class RepoMirrorClient {
  private readonly logger = new Logger(RepoMirrorClient.name);
  private readonly key: Buffer | null;

  constructor(
    private readonly redis: RedisService,
    @InjectEnv() env: Env,
  ) {
    this.key = env.AGENTS_SERVICE_TOKEN ? deriveSourceKey(env.AGENTS_SERVICE_TOKEN) : null;
  }

  /** A server runner serves mirror reads now. */
  async available(): Promise<boolean> {
    if (!this.key) return false;
    try {
      return (await this.redis.client.zrangebyscore(GIT_READERS, Date.now(), '+inf', 'LIMIT', 0, 1)).length > 0;
    } catch {
      return false;
    }
  }

  /** The API saw the repo's mirror fetched lately: a request needs no upstream. */
  async fresh(workspaceId: string, repo: string): Promise<boolean> {
    try {
      return (await this.redis.client.exists(mirrorFreshKey(workspaceId, repo))) > 0;
    } catch {
      return false;
    }
  }

  /** Something new was pushed: the next read fetches first. */
  async stale(workspaceId: string, repo: string): Promise<void> {
    await this.redis.client.del(mirrorFreshKey(workspaceId, repo)).catch(() => undefined);
  }

  /**
   * One read from a runner's mirror. Null when no mirror answered; `404` and `400` for a ref or
   * path the mirror says isn't there or isn't well formed.
   */
  async read<T>(request: MirrorRequest, waitMs: number = READ_LIMITS.mirrorWaitMs): Promise<{ result: T; fetchedAt: string | null } | null> {
    if (!this.key || !(await this.available())) return null;
    const id = randomUUID();
    const body = { id, expiresAt: new Date(Date.now() + waitMs).toISOString(), ...request };
    const sealed = seal(this.key, gitRequestAad(id), Buffer.from(JSON.stringify(body), 'utf8'));
    // A connection of its own: BLPOP holds it while it waits.
    const waiter = this.redis.client.duplicate({ maxRetriesPerRequest: 1 });
    try {
      await this.redis.client.xadd(GIT_REQUESTS_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'id', id, 'sealed', sealed);
      const reply = await waiter.blpop(gitReplyKey(id), Math.max(1, Math.ceil(waitMs / 1000)));
      if (!reply) {
        this.logger.debug(`Mirror read ${request.op} of ${request.repo}: no runner answered in time`);
        return null;
      }
      const opened = open(this.key, gitReplyAad(id), reply[1]);
      if (!opened) {
        this.logger.warn(`Mirror read ${id}: its reply can't be opened (does the runner have this API's AGENTS_SERVICE_TOKEN?)`);
        return null;
      }
      const answer = JSON.parse(opened.toString('utf8')) as MirrorReply<T>;
      if (!answer.ok) {
        if (answer.error.code === 'not_found') throw notFound(answer.error.message);
        if (answer.error.code === 'invalid') throw invalid(answer.error.message);
        this.logger.debug(`Mirror read ${request.op} of ${request.repo}: ${answer.error.code}${answer.error.warming ? ' (warming)' : ''}`);
        return null;
      }
      await this.noteFetched(request, answer.fetchedAt);
      return { result: answer.result, fetchedAt: answer.fetchedAt };
    } catch (error) {
      if (error instanceof AppError) throw error;
      this.logger.debug(`Mirror read ${request.op} of ${request.repo}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    } finally {
      waiter.disconnect();
    }
  }

  /** A mirror that fetched in the last 30 seconds stays fresh for the rest of them. */
  private async noteFetched(request: MirrorRequest, fetchedAt: string | null): Promise<void> {
    if (!fetchedAt) return;
    const left = READ_LIMITS.mirrorFreshSeconds - Math.floor((Date.now() - Date.parse(fetchedAt)) / 1000);
    if (left <= 0) return;
    await this.redis.client.set(mirrorFreshKey(request.workspaceId, request.repo), '1', 'EX', left).catch(() => undefined);
  }
}

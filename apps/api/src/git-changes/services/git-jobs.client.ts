import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { GIT_READERS } from '../../github/lib/git-reads.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { deriveSourceKey, open, seal } from '../../sources/lib/envelope.js';
import { GIT_JOB_WAIT_MS, GIT_JOBS_STREAM, type GitJob, type GitJobReply, gitJobAad, gitJobReplyAad, gitJobReplyKey } from '../lib/git-jobs.js';

/** The stream is cut to about this many jobs (they expire in a minute). */
const MAX_STREAM_LENGTH = 1_000;

/** Why a job didn't come back: no runner serves jobs, none answered in time, or Redis is away. */
export type GitJobFailure = 'no_runner' | 'timeout' | 'unavailable';

export class GitJobError extends Error {
  constructor(readonly reason: GitJobFailure) {
    super(reason);
  }
}

/**
 * Git jobs (contracts/git-changes.md, "Git jobs"): the API asks the server runners that serve
 * mirror reads to do something in a mirror that pushes, over Redis, sealed with the data sources'
 * key. The job carries a write upstream for one branch: never logged.
 */
@Injectable()
export class GitJobsClient {
  private readonly logger = new Logger(GitJobsClient.name);
  private readonly key: Buffer | null;
  /** How long `run` waits; tests shorten it. */
  waitMs = GIT_JOB_WAIT_MS;

  constructor(
    private readonly redis: RedisService,
    @InjectEnv() env: Env,
  ) {
    this.key = env.AGENTS_SERVICE_TOKEN ? deriveSourceKey(env.AGENTS_SERVICE_TOKEN) : null;
  }

  /** A server runner serves git jobs (and mirror reads) now. */
  async available(): Promise<boolean> {
    if (!this.key) return false;
    try {
      return (await this.redis.client.zrangebyscore(GIT_READERS, Date.now(), '+inf', 'LIMIT', 0, 1)).length > 0;
    } catch {
      return false;
    }
  }

  /** Sends one job and waits for its reply. Throws GitJobError when none comes. */
  async run<T>(job: GitJob): Promise<GitJobReply<T>> {
    if (!this.key) throw new GitJobError('no_runner');
    if (!(await this.available())) throw new GitJobError('no_runner');
    const id = randomUUID();
    const body = { id, expiresAt: new Date(Date.now() + this.waitMs).toISOString(), ...job };
    const sealed = seal(this.key, gitJobAad(id), Buffer.from(JSON.stringify(body), 'utf8'));
    // A connection of its own: BLPOP holds it while it waits.
    const waiter = this.redis.client.duplicate({ maxRetriesPerRequest: 1 });
    try {
      await this.redis.client.xadd(GIT_JOBS_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'id', id, 'sealed', sealed);
      const reply = await waiter.blpop(gitJobReplyKey(id), Math.max(1, Math.ceil(this.waitMs / 1000)));
      if (!reply) throw new GitJobError('timeout');
      const opened = open(this.key, gitJobReplyAad(id), reply[1]);
      if (!opened) {
        this.logger.warn(`Git job ${id}: its reply can't be opened (does the runner have this API's AGENTS_SERVICE_TOKEN?)`);
        throw new GitJobError('unavailable');
      }
      return JSON.parse(opened.toString('utf8')) as GitJobReply<T>;
    } catch (error) {
      if (error instanceof GitJobError) throw error;
      this.logger.warn(`Git job ${job.op} for ${job.repo}: ${error instanceof Error ? error.message : String(error)}`);
      throw new GitJobError('unavailable');
    } finally {
      waiter.disconnect();
    }
  }
}

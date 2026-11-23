import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { rateLimited, unauthorized } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { isActiveStatus } from '../../runs/lib/run-types.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import type { Actor } from '../lib/actor.js';
import { API_KEY_RATE_LIMIT } from '../lib/auth.options.js';
import { User } from '../../users/entities/user.entity.js';
import { deriveRunTokenKey, signRunToken, verifyRunToken } from '../lib/run-token.js';

export interface MintedRunToken {
  token: string;
  expiresAt: Date;
}

/** Requests a run token made in the current window: `otterflo:mcp:rate:run:<runId>:<window>`. */
const rateKey = (runId: string, window: number) => `otterflo:mcp:rate:run:${runId}:${window}`;

/**
 * Run tokens for the MCP server. A token acts as the person the run is for, records changes as
 * "<agent> for <person>", and stops working once the run ends, even before it expires. It gets
 * the same budget of requests as a workspace API key (API_KEY_RATE_LIMIT).
 */
@Injectable()
export class RunTokensService {
  private readonly logger = new Logger(RunTokensService.name);
  private readonly key: Buffer;

  constructor(
    @InjectEnv() env: Env,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly redis: RedisService,
  ) {
    this.key = deriveRunTokenKey(env.BETTER_AUTH_SECRET);
  }

  mint(input: { runId: string; userId: string; workspaceId: string; agent: ActingAgent; ttlSeconds: number }): MintedRunToken {
    const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.floor(input.ttlSeconds));
    const token = signRunToken(
      { v: 1, run: input.runId, sub: input.userId, ws: input.workspaceId, act: { id: input.agent.id, name: input.agent.name }, exp },
      this.key,
    );
    return { token, expiresAt: new Date(exp * 1000) };
  }

  /** The person a run token acts for, with the run's agent. Workspace membership is checked by callers. */
  async authenticate(token: string): Promise<Actor> {
    let claims;
    try {
      claims = verifyRunToken(token, this.key);
    } catch {
      throw unauthorized('This run token is not valid or has expired.');
    }
    if (!isUuid(claims.run) || !isUuid(claims.sub) || !isUuid(claims.ws)) throw unauthorized('This run token is not valid.');
    await this.countRequest(claims.run);
    // A plain query: the runs module imports auth, not the other way round.
    const rows = (await this.dataSource.query(
      `SELECT "status", "started_by", "workspace_id" FROM "runs" WHERE "id" = $1`,
      [claims.run],
    )) as Array<{ status: string; started_by: string; workspace_id: string }>;
    const run = rows[0];
    if (!run || run.started_by !== claims.sub || run.workspace_id !== claims.ws) throw unauthorized('This run token is not valid.');
    if (!isActiveStatus(run.status)) throw unauthorized('This run has ended, so its token no longer works.');
    const user = await this.users.findOneBy({ id: claims.sub });
    if (!user) throw unauthorized('This run token is not valid.');
    return {
      userId: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
      apiKey: { id: `run:${claims.run}`, name: claims.act.name, workspaceId: claims.ws },
      activeWorkspaceId: claims.ws,
      run: { id: claims.run, agent: claims.act, expiresAt: new Date(claims.exp * 1000) },
    };
  }

  /** Counts a request of the run against its budget per window; 429 past it. */
  private async countRequest(runId: string): Promise<void> {
    const { timeWindow, maxRequests } = API_KEY_RATE_LIMIT;
    const key = rateKey(runId, Math.floor(Date.now() / timeWindow));
    let count: number;
    try {
      const results = await this.redis.client.multi().incr(key).pexpire(key, timeWindow).exec();
      count = Number(results?.[0]?.[1] ?? 0);
    } catch (error) {
      // Runs carry on without a count rather than stop while Redis is away.
      this.logger.warn(`Could not count a request of run ${runId}: ${String(error)}`);
      return;
    }
    if (count > maxRequests) throw rateLimited('This run made too many requests. Try again in a minute.');
  }
}

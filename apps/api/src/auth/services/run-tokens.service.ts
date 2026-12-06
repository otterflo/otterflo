import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { rateLimited, unauthorized } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { rowToRun } from '../../runs/lib/run-mapper.js';
import { isActiveStatus } from '../../runs/lib/run-types.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import type { Actor } from '../lib/actor.js';
import { API_KEY_RATE_LIMIT } from '../lib/auth.options.js';
import { Keyring, type MacKeys } from '../../encryption/lib/keyring.js';
import { signRunToken, verifyRunToken } from '../lib/run-token.js';

export interface MintedRunToken {
  token: string;
  expiresAt: Date;
}

/** The run's person and their role in its workspace, read with the run. */
interface RunPerson {
  started_by: string;
  workspace_id: string;
  person_name: string;
  person_email: string;
  person_image: string | null;
  member_role: string | null;
  workspace_name: string;
  workspace_slug: string;
  workspace_logo: string | null;
  workspace_metadata: string | null;
  workspace_created_at: Date;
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
  private readonly keys: MacKeys;

  constructor(
    keyring: Keyring,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
  ) {
    this.keys = keyring.macKeys('run-token');
  }

  mint(input: { runId: string; userId: string; workspaceId: string; agent: ActingAgent; ttlSeconds: number }): MintedRunToken {
    const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.floor(input.ttlSeconds));
    const token = signRunToken(
      { v: 1, run: input.runId, sub: input.userId, ws: input.workspaceId, act: { id: input.agent.id, name: input.agent.name }, exp },
      this.keys.sign,
    );
    return { token, expiresAt: new Date(exp * 1000) };
  }

  /**
   * The person a run token acts for, with the run's agent. One query reads the run, its person
   * and their membership of the run's workspace, as they are now: the actor carries the run
   * (`run.record`), the role (`run.role`, null once they left) and whether the workspace is
   * suspended (`run.suspended`), so the MCP server reads none of them again in this request. Callers still refuse a person who is no longer a member.
   */
  async authenticate(token: string): Promise<Actor> {
    let claims;
    try {
      claims = verifyRunToken(token, this.keys.verify);
    } catch {
      throw unauthorized('This run token is not valid or has expired.');
    }
    if (!isUuid(claims.run) || !isUuid(claims.sub) || !isUuid(claims.ws)) throw unauthorized('This run token is not valid.');
    await this.countRequest(claims.run);
    // A plain query: the runs module imports auth, not the other way round.
    const rows = (await this.dataSource.query(
      `SELECT r.*, u."name" AS "person_name", u."email" AS "person_email", u."image" AS "person_image", m."role" AS "member_role",
         w."name" AS "workspace_name", w."slug" AS "workspace_slug", w."logo" AS "workspace_logo",
         w."metadata" AS "workspace_metadata", w."created_at" AS "workspace_created_at",
         EXISTS (SELECT 1 FROM "workspace_suspensions" s WHERE s."workspace_id" = r."workspace_id" AND s."lifted_at" IS NULL) AS "workspace_suspended"
       FROM "runs" r
       JOIN "users" u ON u."id" = r."started_by"
       JOIN "workspaces" w ON w."id" = r."workspace_id"
       LEFT JOIN "workspace_members" m ON m."workspace_id" = r."workspace_id" AND m."user_id" = r."started_by"
       WHERE r."id" = $1`,
      [claims.run],
    )) as Array<Record<string, unknown> & RunPerson>;
    const row = rows[0];
    if (!row || row.started_by !== claims.sub || row.workspace_id !== claims.ws) throw unauthorized('This run token is not valid.');
    // A lead waiting for the agents it started holds nothing: its token works again once it is woken (contracts/agent-swarms.md, "Run").
    if (String(row.status) === 'waiting_helpers') throw unauthorized('This run is waiting for the agents it started.');
    if (!isActiveStatus(String(row.status))) throw unauthorized('This run has ended, so its token no longer works.');
    const record = rowToRun(row);
    record.workspace = {
      id: row.workspace_id,
      name: row.workspace_name,
      slug: row.workspace_slug,
      logo: row.workspace_logo,
      metadata: row.workspace_metadata,
      createdAt: row.workspace_created_at,
    };
    return {
      userId: claims.sub,
      name: row.person_name,
      email: row.person_email,
      image: row.person_image ?? null,
      apiKey: { id: `run:${claims.run}`, name: claims.act.name, workspaceId: claims.ws },
      activeWorkspaceId: claims.ws,
      run: {
        id: claims.run,
        agent: claims.act,
        expiresAt: new Date(claims.exp * 1000),
        record,
        role: row.member_role === null ? null : primaryRole(row.member_role),
        suspended: row.workspace_suspended === true,
      },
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

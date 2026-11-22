import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { unauthorized } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { isActiveStatus } from '../../runs/lib/run-types.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import type { Actor } from '../lib/actor.js';
import { User } from '../../users/entities/user.entity.js';
import { deriveRunTokenKey, signRunToken, verifyRunToken } from '../lib/run-token.js';

export interface MintedRunToken {
  token: string;
  expiresAt: Date;
}

/**
 * Run tokens for the MCP server. A token acts as the person the run is for, records changes as
 * "<agent> for <person>", and stops working once the run ends, even before it expires.
 */
@Injectable()
export class RunTokensService {
  private readonly key: Buffer;

  constructor(
    @InjectEnv() env: Env,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(User) private readonly users: Repository<User>,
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
      run: { id: claims.run, agent: claims.act },
    };
  }
}

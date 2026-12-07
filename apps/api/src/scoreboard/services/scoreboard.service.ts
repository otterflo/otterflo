import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { forbidden, unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { includedModelsFrom } from '../../model-providers/lib/included-models.js';
import type { ScoreboardDto } from '../dto/scoreboard.dto.js';
import { type Query, SCOREBOARD_DAYS, type Scoreboard, scoreboard } from '../lib/scoreboard.js';

/** Each query gives up after this long. */
const STATEMENT_TIMEOUT = '15s';
/** Postgres' query_canceled: the statement timeout. */
const QUERY_CANCELED = '57014';

/**
 * The alpha's scoreboard (contracts/product-api.md, "Scoreboard (server admins)"): for the server's admins, signed in
 * in a browser, never workspace owners. Its queries (lib/scoreboard.ts) run in one read-only transaction, each for
 * at most 15 seconds.
 */
@Injectable()
export class ScoreboardService {
  private readonly included: { monthlyCents: number; dailyCents: number };

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectEnv() env: Env,
    private readonly cloud: CloudService,
  ) {
    const included = includedModelsFrom(env);
    this.included = { monthlyCents: included?.monthlyCents ?? 0, dailyCents: included?.dailyCents ?? 0 };
  }

  async get(actor: Actor, days: number = SCOREBOARD_DAYS.default): Promise<ScoreboardDto> {
    if (actor.apiKey || actor.run) throw forbidden('The scoreboard needs a server admin signed in, in a browser: not an API key.');
    if (!(await this.cloud.isServerAdmin(actor))) throw forbidden("Only the server's admins can see the scoreboard.");
    return this.read(days);
  }

  private async read(days: number): Promise<Scoreboard> {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      await runner.query('BEGIN READ ONLY');
      await runner.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
      const query: Query = (sql, params) => runner.query(sql, params);
      const value = await scoreboard(query, { now: new Date(), days, includedMonthlyCents: this.included.monthlyCents, includedDailyCents: this.included.dailyCents });
      await runner.query('COMMIT');
      return value;
    } catch (error) {
      await runner.query('ROLLBACK').catch(() => undefined);
      if ((error as { driverError?: { code?: string }; code?: string }).driverError?.code === QUERY_CANCELED || (error as { code?: string }).code === QUERY_CANCELED) {
        throw unavailable('The scoreboard took too long to count. Try a shorter window.');
      }
      throw error;
    } finally {
      await runner.release();
    }
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { displayName } from '../../auth/lib/actor.js';
import { runnerKindSql } from '../../run-locations/lib/runner-rows.js';
import type { Runner } from '../../runners/entities/runner.entity.js';
import { macTurnedOffMessage, revokedRunMessage } from '../../runners/lib/runner-types.js';
import { RunnersService } from '../../runners/services/runners.service.js';
import type { RunnerSelfDto } from '../dto/runner-codes.dto.js';

/** Rows from `UPDATE … RETURNING`: node-postgres answers them as [rows, count]. */
function returned<T>(result: unknown[]): T[] {
  return Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]);
}

/** What a server's open runs say when it signs itself out. */
export const serverSignedOutMessage = (name: string) => `${name} was signed out of Otterflo, so this run ended.`;

/**
 * A runner asking about itself with its own token (contracts/run-locations.md, "Signing the runner
 * in: a code"): who it is, without marking it online or taking work, and signing itself out
 * (`otterflo-runner logout`), which revokes its token as removing it in Settings does.
 */
@Injectable()
export class RunnerSelfService {
  private readonly logger = new Logger(RunnerSelfService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly runners: RunnersService,
  ) {}

  /** Who the token is: read only, so it changes nothing (not even the runner's last-seen time). */
  async me(runner: Runner): Promise<RunnerSelfDto> {
    await this.runners.limit(runner.id, 'poll');
    const rows: Array<{ kind: 'workspace' | 'mac' | 'server'; workspace_name: string; person_name: string | null; person_email: string | null }> = await this.dataSource.query(
      `SELECT ${runnerKindSql('n')} AS "kind", w."name" AS "workspace_name", u."name" AS "person_name", u."email" AS "person_email"
       FROM "runners" n JOIN "workspaces" w ON w."id" = n."workspace_id" LEFT JOIN "users" u ON u."id" = n."personal_user_id"
       WHERE n."id" = $1`,
      [runner.id],
    );
    const row = rows[0]!;
    return {
      runner: {
        id: runner.id,
        name: runner.name,
        kind: row.kind,
        workspaceId: runner.workspaceId,
        workspace: { id: runner.workspaceId, name: row.workspace_name },
        person: runner.personalUserId ? { userId: runner.personalUserId, name: row.person_email ? displayName({ name: row.person_name ?? '', email: row.person_email }) : 'Former member' } : null,
        version: runner.version,
      },
    };
  }

  /**
   * Signs the runner out: its token stops working at once, a poll waiting on it answers 401, its
   * open runs end, and the sources it served become unreachable, as `DELETE /v1/runners/:id` does.
   */
  async logout(runner: Runner): Promise<void> {
    const revoked = returned<{ name: string; kind: string }>(
      await this.dataSource.query(
        `UPDATE "runners" n SET "revoked_at" = now(), "revoked_by" = n."personal_user_id" WHERE n."id" = $1 AND n."revoked_at" IS NULL RETURNING n."name", ${runnerKindSql('n')} AS "kind"`,
        [runner.id],
      ),
    );
    const row = revoked[0];
    if (!row) return;
    await this.runners.inbox(runner.id, { type: 'revoked' }).catch((error: unknown) => this.logger.warn(`Runner ${runner.id}: could not wake its poll: ${String(error)}`));
    const message = row.kind === 'mac' ? macTurnedOffMessage(row.name) : row.kind === 'server' ? serverSignedOutMessage(row.name) : revokedRunMessage(row.name);
    const runs: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "runs" WHERE "runner_id" = $1 AND "finished_at" IS NULL AND "status" IN ('queued', 'running', 'waiting_approval', 'stopped')`,
      [runner.id],
    );
    for (const run of runs) await this.runners.failRun(run.id, message);
    const sourceMessage = `The runner ${row.name} was signed out. Give this source another runner or a connection.`;
    await this.dataSource.query(
      `UPDATE "sources" SET "status" = 'unreachable', "updated_at" = now(),
         "last_check" = jsonb_build_object('status', 'unreachable', 'message', $2::text, 'problems', jsonb_build_array($2::text), 'warnings', '[]'::jsonb, 'serverVersion', NULL, 'tables', COALESCE(jsonb_array_length("catalog"->'tables'), 0))
       WHERE "runner_id" = $1`,
      [runner.id, sourceMessage],
    );
  }
}

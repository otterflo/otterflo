import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { RoutineFoldersService } from '../../routines/services/routine-folders.service.js';
import type { RunAgent, RunKind, RunStatus } from '../../runs/lib/run-types.js';
import type { HistoryRunDto } from '../dto/history.dto.js';

interface RunRow {
  id: string;
  kind: RunKind;
  status: RunStatus;
  agent: RunAgent;
  started_by: string;
  person_name: string | null;
  chat_id: string | null;
  task_id: string | null;
  finished_at: Date | null;
  routine_id: string | null;
  routine_name: string | null;
  routine_team_id: string | null;
}

/** The runs behind History's changes, as one reader may know them: whose chat or task it was is for the person it worked for alone. */
@Injectable()
export class HistoryRunsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly folders: RoutineFoldersService,
  ) {}

  /** These runs, newest first. */
  async byId(workspaceId: string, readerId: string, runIds: ReadonlyArray<string | null>): Promise<Map<string, HistoryRunDto>> {
    const ids = [...new Set(runIds.flatMap((id) => id ?? []))];
    if (!ids.length) return new Map();
    const rows: RunRow[] = await this.dataSource.query(
      `SELECT r."id", r."kind", r."status", r."agent", r."started_by", u."name" AS "person_name", r."chat_id", r."task_id", r."finished_at",
              o."id" AS "routine_id", o."name" AS "routine_name", o."team_id" AS "routine_team_id"
       FROM "runs" r LEFT JOIN "users" u ON u."id" = r."started_by" LEFT JOIN "routines" o ON o."id" = r."routine_id"
       WHERE r."workspace_id" = $1 AND r."id" = ANY($2::uuid[])
       ORDER BY r."created_at" DESC, r."id"`,
      [workspaceId, ids],
    );
    // A routine is seen by whoever can read its folder, as on the Routines page.
    const reach = rows.some((row) => row.routine_id) ? await this.folders.reach(workspaceId, readerId) : null;
    return new Map(
      rows.map((row) => {
        const own = row.started_by === readerId;
        const sees = reach && row.routine_team_id && this.folders.canRead(reach, row.routine_team_id);
        return [
          row.id,
          {
            id: row.id,
            kind: row.kind,
            status: row.status,
            agent: { id: row.agent.id, name: row.agent.name },
            person: { userId: row.started_by, name: row.person_name ?? '' },
            chatId: own ? row.chat_id : null,
            taskId: own ? row.task_id : null,
            routine: sees ? { id: row.routine_id!, name: row.routine_name! } : null,
            finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
          },
        ];
      }),
    );
  }
}

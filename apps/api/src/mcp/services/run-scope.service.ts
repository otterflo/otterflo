import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { unauthorized } from '../../common/lib/errors.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { isActiveStatus } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { ToolError } from '../lib/paths.js';
import type { RunTeam } from '../lib/run-scope.js';

/**
 * Where a run token reaches. A task run works in its task's team, as the task is now (the same
 * folder the worker's storage tokens get); a chat run reaches what its person does.
 */
@Injectable()
export class RunScopeService {
  constructor(
    private readonly runs: RunsService,
    private readonly tasks: TasksService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** The run, while it is still going. */
  async activeRun(runId: string): Promise<Run> {
    const run = await this.runs.byId(runId);
    if (!run || !isActiveStatus(run.status)) throw unauthorized('This run has ended, so its token no longer works.');
    return run;
  }

  /** The team a task run works in; null for a chat run. */
  async teamOf(run: Run): Promise<RunTeam | null> {
    if (run.kind !== 'task' || !run.taskId) return null;
    const rootId = await this.rootOfTask(run.workspaceId, run.taskId);
    const rows: Array<{ id: string; name: string; key: string; root_id: string }> = rootId
      ? await this.dataSource.query(`SELECT "id", "name", "key", "root_id" FROM "teams" WHERE "workspace_id" = $1 AND "root_id" = $2`, [
          run.workspaceId,
          rootId,
        ])
      : [];
    const team = rows[0];
    if (!team) throw new ToolError(`${run.taskId}'s file was not found, so this run has no folder to work in.`);
    return { id: team.id, name: team.name, key: team.key, rootId: team.root_id };
  }

  /** The folder (share root) of the file that owns a task ID, or null when there is none. */
  async rootOfTask(workspaceId: string, taskId: string): Promise<string | null> {
    return (await this.tasks.folderOf(workspaceId, taskId))?.rootId ?? null;
  }
}

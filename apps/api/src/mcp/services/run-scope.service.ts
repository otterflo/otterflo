import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { unauthorized } from '../../common/lib/errors.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { isActiveStatus } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { SwarmsService } from '../../swarms/services/swarms.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { ToolError } from '../lib/paths.js';
import type { RunTeam } from '../lib/run-scope.js';
import type { WriteGuard } from '../lib/workspace-files.js';

/** What a lead waiting for the agents it started hears, as the run tokens say it (auth/services/run-tokens.service.ts). */
export const WAITING_FOR_HELPERS = 'This run is waiting for the agents it started.';

/**
 * Where a run token reaches. A task run works in its task's team, as the task is now (the same
 * folder the runner's storage tokens get); a chat run reaches what its person does. Its writes
 * through the MCP tools keep to its folder (onboarding), its one file (a fix), its scope (a helper:
 * contracts/agent-swarms.md, "Scope"), and out of the scopes of the helpers it leads that work now.
 */
@Injectable()
export class RunScopeService {
  constructor(
    private readonly runs: RunsService,
    private readonly tasks: TasksService,
    private readonly swarms: SwarmsService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** The run, while it is still at work. */
  async activeRun(runId: string): Promise<Run> {
    const run = await this.runs.byId(runId);
    // A lead waiting for its helpers holds nothing: its token works again once it is woken (contracts/agent-swarms.md, "Run").
    if (run?.status === 'waiting_helpers') throw unauthorized(WAITING_FOR_HELPERS);
    if (!run || !isActiveStatus(run.status)) throw unauthorized('This run has ended, so its token no longer works.');
    return run;
  }

  /**
   * Where the run's MCP writes may go (ScopedWorkspaceFiles): null for a run kept to nothing. A
   * helper's scope is read once per request; a lead's held paths are read at each write, since its
   * helpers end meanwhile.
   */
  async writesOf(run: Run): Promise<WriteGuard | null> {
    const [helper, leads] = await Promise.all([run.swarmId ? this.swarms.scopeOf(run.id) : Promise.resolve(null), this.leadsHelpers(run.id)]);
    const guard: WriteGuard = {
      ...(run.writeScope ? { folder: { path: run.writeScope.path, ...(run.writeScope.file ? { file: true } : {}) } } : {}),
      ...(helper ? { helper } : {}),
      ...(leads ? { held: (path: string) => this.swarms.heldScope(run, path) } : {}),
    };
    return Object.keys(guard).length ? guard : null;
  }

  /** Whether the run leads helpers that are still going: then its writes keep out of their scopes. */
  private async leadsHelpers(runId: string): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "swarms" s JOIN "swarm_helpers" h ON h."swarm_id" = s."id" WHERE s."lead_run_id" = $1 AND h."state" IN ('pending', 'queued') LIMIT 1`,
      [runId],
    );
    return rows.length > 0;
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

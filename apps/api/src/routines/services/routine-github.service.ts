import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { Routine } from '../entities/routine.entity.js';
import { lockRoutine } from '../lib/routine-lock.js';
import type { GithubFiring, GithubTrigger } from '../lib/routine-types.js';
import { RoutineFiringService } from './routine-firing.service.js';
import { RoutineFoldersService } from './routine-folders.service.js';

/** A comment's text kept with its firing, as a webhook's body is: at most this many characters. */
const COMMENT_CHARS = 20_000;

/**
 * GitHub triggers (contracts/routines.md, "GitHub"): the GitHub module tells this service of a
 * comment on a task's pull request, or a failed check, and the workspace's routines that listen
 * to it, in a folder that holds the task, fire a follow-up run on that task.
 */
@Injectable()
export class RoutineGithubService {
  private readonly logger = new Logger(RoutineGithubService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly firing: RoutineFiringService,
    private readonly folders: RoutineFoldersService,
    private readonly tasks: TasksService,
  ) {}

  /**
   * Fires the routines that listen to `event` for its task. `text` is a comment's text (data from
   * outside, for the run only). `check.failed` fires once per routine, pull request and head
   * commit. Returns the firings started.
   */
  async fire(workspaceId: string, event: GithubFiring, text: string | null): Promise<string[]> {
    const where = await this.tasks.folderOf(workspaceId, event.taskId);
    if (!where) return [];
    const routines = await this.dataSource
      .getRepository(Routine)
      .createQueryBuilder('routine')
      .where('routine.workspaceId = :workspaceId', { workspaceId })
      .andWhere(`routine.triggers @> :github::jsonb`, { github: JSON.stringify([{ kind: 'github' }]) })
      .getMany();
    const teams = await this.folders.teams(workspaceId);
    const fired: string[] = [];
    for (const routine of routines) {
      const trigger = routine.triggers.find((t): t is GithubTrigger => t.kind === 'github' && t.on.includes(event.event));
      if (!trigger) continue;
      const folder = await this.folders.folder(workspaceId, routine.teamId, routine.projectId, teams);
      if (!folder || folder.rootId !== where.rootId || !isAtOrInside(where.path, folder.path)) continue;
      const firingId = await this.dataSource.transaction(async (tx) => {
        await lockRoutine(tx, routine.id);
        if (event.event === 'check.failed' && event.headSha) {
          const seen: unknown[] = await tx.query(
            `SELECT 1 FROM "routine_firings" WHERE "routine_id" = $1 AND "trigger_kind" = 'github'
               AND "github"->>'event' = 'check.failed' AND "github"->>'headSha' = $2
               AND ("github"->'pullRequest'->>'number')::int = $3 LIMIT 1`,
            [routine.id, event.headSha, event.pullRequest.number],
          );
          if (seen.length) return null;
        }
        const cut = text === null ? null : [...text].slice(0, COMMENT_CHARS).join('');
        return this.firing.record(
          {
            routine,
            kind: 'github',
            triggerId: trigger.id,
            receivedAt: new Date(),
            github: event,
            payload: cut === null ? null : { contentType: 'text/markdown', bytes: Buffer.byteLength(text!, 'utf8'), truncated: cut.length < text!.length, text: cut },
          },
          tx,
        );
      });
      if (!firingId) continue;
      try {
        await this.firing.start(firingId);
        fired.push(firingId);
      } catch (error) {
        this.logger.error(`Routine ${routine.id}: GitHub firing ${firingId} could not start: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return fired;
  }
}

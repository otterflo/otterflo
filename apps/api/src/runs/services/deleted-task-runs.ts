import { Injectable, type OnModuleInit } from '@nestjs/common';
import { TaskRemovals } from '../../tasks/services/task-removals.js';
import { SUSPENSION_STOPPER } from '../../workspaces/lib/suspensions.js';
import { RunsService } from './runs.service.js';

/**
 * Stops the runs going on a task whose file was deleted, as stopped by whoever deleted it (Otterflo
 * when storage doesn't say), as deleting a chat stops the runs at work in it: a lead's agents stop
 * with it (contracts/agent-swarms.md, "Stopping").
 */
@Injectable()
export class DeletedTaskRuns implements OnModuleInit {
  constructor(
    private readonly removals: TaskRemovals,
    private readonly runs: RunsService,
  ) {}

  onModuleInit(): void {
    this.removals.set(async ({ workspaceId, taskIds, by }) => {
      await this.runs.stopOnDeletedTasks(workspaceId, taskIds, by ? { userId: by.userId, name: by.name } : SUSPENSION_STOPPER);
    });
  }
}

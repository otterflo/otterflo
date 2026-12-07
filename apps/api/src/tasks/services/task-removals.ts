import { Injectable } from '@nestjs/common';
import type { Author } from '../../storage/lib/storage.types.js';

/** Tasks whose files were deleted, with no other file holding their IDs: the tasks are gone. */
export interface RemovedTasks {
  workspaceId: string;
  taskIds: string[];
  /** Who deleted them, as storage recorded it; null when it doesn't say. */
  by: Author | null;
}

export type TaskRemovalListener = (removed: RemovedTasks) => Promise<void>;

/**
 * Lets the runs module stop the runs going on tasks whose files were deleted, without the tasks
 * module depending on it: deleting a lead's task stops its tree, as deleting its chat does
 * (contracts/agent-swarms.md, "Stopping"). Called while the delete event is applied and before the
 * index forgets the files, so a listener that fails fails the event, which is applied again.
 */
@Injectable()
export class TaskRemovals {
  private listener: TaskRemovalListener | null = null;

  set(listener: TaskRemovalListener): void {
    this.listener = listener;
  }

  async removed(removed: RemovedTasks): Promise<void> {
    if (this.listener && removed.taskIds.length) await this.listener(removed);
  }
}

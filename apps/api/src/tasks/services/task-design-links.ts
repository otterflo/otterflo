import { Injectable } from '@nestjs/common';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import type { Acting } from './tasks.service.js';

/** What the task tools need of task design links (contracts/icons-and-design-links.md, "Agents"). */
export interface TaskDesignLinker {
  /**
   * The paths of the task's linked designs an agent may be told of: ones `storage` (the agent's
   * own file token) opens, in the task's own team folder, so a step that shows them never names a
   * folder its readers can't open.
   */
  designPathsOf(acting: Acting, workspaceId: string, taskId: string, storage?: () => Promise<StorageSession>): Promise<string[]>;
  /** Links and unlinks designs by path; a path that isn't a design the person can see fails with nothing saved. */
  change(acting: Acting, workspaceId: string, taskId: string, link: string[], unlink: string[], storage?: () => Promise<StorageSession>): Promise<void>;
}

/**
 * Lets the design links module serve the task tools (get_task's `designs`, update_task's
 * `linkDesigns` and `unlinkDesigns`) without the tasks module depending on it, as TaskRemovals
 * does for runs.
 */
@Injectable()
export class TaskDesignLinks {
  private linker: TaskDesignLinker | null = null;

  set(linker: TaskDesignLinker): void {
    this.linker = linker;
  }

  get current(): TaskDesignLinker | null {
    return this.linker;
  }
}

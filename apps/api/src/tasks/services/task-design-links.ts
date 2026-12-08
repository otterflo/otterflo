import { Injectable } from '@nestjs/common';
import type { Acting } from './tasks.service.js';

/** What the task tools need of task design links (contracts/icons-and-design-links.md, "Agents"). */
export interface TaskDesignLinker {
  /** The paths of the task's linked designs the acting person can see. */
  designPathsOf(acting: Acting, workspaceId: string, taskId: string): Promise<string[]>;
  /** Links and unlinks designs by path; a path that isn't a design the person can see fails with nothing saved. */
  change(acting: Acting, workspaceId: string, taskId: string, link: string[], unlink: string[]): Promise<void>;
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

import { Injectable, Logger } from '@nestjs/common';
import type { Author } from '../../storage/lib/storage.types.js';

/**
 * A task file the index stored: new to it (`created`), or a newer version of a row it had. The
 * automations' task triggers listen to these (contracts/automations.md, "Event").
 */
export interface TaskChange {
  workspaceId: string;
  nodeId: string;
  rootId: string;
  path: string;
  taskId: string | null;
  title: string;
  /** The status the row had; null when the index had no row for the file. */
  from: string | null;
  to: string | null;
  created: boolean;
  version: number;
  /** Who saved the version. */
  by: Author | null;
  at: string;
}

export type TaskChangeListener = (change: TaskChange) => void | Promise<void>;

/**
 * In-process listeners for the task index's writes. They are called in the background, after the
 * row is stored, so a slow or failing listener never holds up or breaks the index. A change is
 * reported by whichever write stores its version first; a reindex reports nothing.
 */
@Injectable()
export class TaskChangeHooks {
  private readonly logger = new Logger(TaskChangeHooks.name);
  private readonly listeners = new Set<TaskChangeListener>();

  add(listener: TaskChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get listening(): boolean {
    return this.listeners.size > 0;
  }

  changed(change: TaskChange): void {
    for (const listener of this.listeners) {
      void Promise.resolve()
        .then(() => listener(change))
        .catch((error: unknown) => this.logger.warn(`A task change listener failed for ${change.path}: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
}

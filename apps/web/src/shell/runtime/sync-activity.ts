/**
 * Writes this tab is making to the storage service: uploads, saves and rewinds. The workspace row
 * shows "Syncing 3 files" while they run and "1 file didn't sync" when one fails; the explorer
 * shows the syncing icon on the rows they touch.
 */

export type SyncTaskKind = "upload" | "save" | "rewind" | "create" | "rename" | "move" | "delete";

export interface SyncTask {
  id: string;
  kind: SyncTaskKind;
  /** The file's name, for messages. */
  label: string;
  /** The file it writes, once known. */
  nodeId?: string;
  /** The folder an upload goes into. */
  parentId?: string;
  status: "running" | "failed";
  error?: string;
  /** Runs the same write again. */
  retry?: () => void;
}

export interface SyncActivitySnapshot {
  running: number;
  failed: readonly SyncTask[];
  /** Rows with a write in flight. */
  busyNodes: ReadonlySet<string>;
  tasks: readonly SyncTask[];
}

const EMPTY: SyncActivitySnapshot = Object.freeze({
  running: 0,
  failed: [],
  busyNodes: new Set<string>(),
  tasks: [],
});

let counter = 0;

export class SyncActivityStore {
  readonly #tasks = new Map<string, SyncTask>();
  readonly #listeners = new Set<() => void>();
  #snapshot: SyncActivitySnapshot = EMPTY;

  getSnapshot = (): SyncActivitySnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /**
   * Runs a write and tracks it. A failure stays listed (with a retry) until it succeeds or is
   * dismissed, and is rethrown to the caller.
   */
  async track<T>(
    meta: { kind: SyncTaskKind; label: string; nodeId?: string; parentId?: string },
    write: () => Promise<T>,
  ): Promise<T> {
    const id = `sync-${++counter}`;
    const attempt = async (): Promise<T> => {
      this.#set({ id, ...meta, status: "running" });
      try {
        const result = await write();
        this.#tasks.delete(id);
        this.#emit();
        return result;
      } catch (error) {
        this.#set({
          id,
          ...meta,
          status: "failed",
          error: error instanceof Error ? error.message : String(error),
          retry: () => void attempt().catch(() => {}),
        });
        throw error;
      }
    };
    return attempt();
  }

  dismiss(id: string): void {
    if (this.#tasks.delete(id)) this.#emit();
  }

  dismissFailed(): void {
    let changed = false;
    for (const [id, task] of this.#tasks) {
      if (task.status === "failed") {
        this.#tasks.delete(id);
        changed = true;
      }
    }
    if (changed) this.#emit();
  }

  #set(task: SyncTask): void {
    this.#tasks.set(task.id, task);
    this.#emit();
  }

  #emit(): void {
    if (this.#tasks.size === 0) {
      this.#snapshot = EMPTY;
    } else {
      const tasks = [...this.#tasks.values()];
      const busyNodes = new Set<string>();
      for (const task of tasks) {
        if (task.status === "running" && task.nodeId) busyNodes.add(task.nodeId);
      }
      this.#snapshot = {
        running: tasks.filter((task) => task.status === "running").length,
        failed: tasks.filter((task) => task.status === "failed"),
        busyNodes,
        tasks,
      };
    }
    for (const listener of this.#listeners) listener();
  }
}

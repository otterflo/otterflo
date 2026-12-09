// What opens or moves an extraction window (contracts/memory.md, "Extraction", "When"): a
// person's message posted in a chat, a comment added to a task. The chats and tasks services say
// so here, in one line each, without depending on the memory module; memory's windows service
// listens. Runs ending come through RunsService.onRunEnded. Framework-free.

export type MemoryActivity =
  | { kind: 'message'; workspaceId: string; chatId: string; at?: Date }
  | { kind: 'comment'; workspaceId: string; taskId: string; at?: Date };

type Listener = (activity: MemoryActivity) => void | Promise<void>;

const listeners = new Set<Listener>();

export const memoryActivity = {
  /** Listens; returns a function that stops listening. */
  listen(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Something happened. Never throws and never waits: memory is best effort. */
  happened(activity: MemoryActivity): void {
    for (const listener of listeners) {
      void Promise.resolve()
        .then(() => listener(activity))
        .catch(() => undefined);
    }
  },
};

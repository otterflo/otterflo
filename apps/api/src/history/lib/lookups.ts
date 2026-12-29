// What the storage service gives one reader while one page of History is put together: each thing
// is asked for once, and a page that has asked for a lot ends where it is instead of asking on.
// Framework-free.
import type { StorageWait } from '../../files-home/services/visible-files.service.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';

/** A page looks no further back once it asked for this many things, or looked for this long. */
export const MAX_LOOKUPS = 300;
export const LOOK_FOR_MS = 4_000;
/** The storage service has this long in all: then the page fails, since a name it didn't check is never told. */
export const ANSWER_WITHIN_MS = 10_000;

export class Lookups {
  private readonly nodes = new Map<string, StorageNode>();
  private readonly asked = new Set<string>();
  private readonly started = Date.now();
  /** The storage service's own time: what the database takes in between is not held against it. */
  private readonly wait: StorageWait = { leftMs: ANSWER_WITHIN_MS };

  /** `ask` gives the ones of these ids the reader can open, or throws when it can't tell before `wait` is over. */
  constructor(private readonly ask: (ids: string[], wait: StorageWait) => Promise<ReadonlyMap<string, StorageNode>>) {}

  /** What the reader can open, of what was looked up. */
  get given(): ReadonlyMap<string, StorageNode> {
    return this.nodes;
  }

  /** Whether this page has looked far enough. */
  get spent(): boolean {
    return this.asked.size >= MAX_LOOKUPS || Date.now() - this.started >= LOOK_FOR_MS;
  }

  async look(ids: Iterable<string>): Promise<void> {
    const fresh = [...new Set(ids)].filter((id) => !this.asked.has(id));
    if (!fresh.length) return;
    for (const [id, node] of await this.ask(fresh, this.wait)) this.nodes.set(id, node);
    for (const id of fresh) this.asked.add(id);
  }
}

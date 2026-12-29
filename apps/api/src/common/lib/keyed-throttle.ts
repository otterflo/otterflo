/**
 * Work that would come too often, per key: the first call runs it at once, and calls that follow
 * within `everyMs` run it once more at the end of that time, with the newest item. So work that
 * reads what is there now never misses the last change. Framework-free.
 */
export class KeyedThrottle<T> {
  private readonly pending = new Map<string, { next: { item: T } | null; timer: NodeJS.Timeout }>();

  constructor(
    private readonly work: (item: T) => void | Promise<void>,
    private readonly everyMs: number,
  ) {}

  /** Something changed for `key`: its work runs now, or once its time is over. */
  touch(key: string, item: T): void {
    const waiting = this.pending.get(key);
    if (waiting) {
      waiting.next = { item };
      return;
    }
    const timer = setTimeout(() => {
      const { next } = this.pending.get(key)!;
      this.pending.delete(key);
      if (next) this.touch(key, next.item);
    }, this.everyMs);
    timer.unref?.();
    this.pending.set(key, { next: null, timer });
    void this.work(item);
  }

  /** Keys whose time isn't over. */
  get size(): number {
    return this.pending.size;
  }

  /** Runs what waits now, and waits for it: before the server stops. */
  async flush(): Promise<void> {
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const { timer } of waiting) clearTimeout(timer);
    await Promise.all(waiting.map(({ next }) => next && this.work(next.item)));
  }
}

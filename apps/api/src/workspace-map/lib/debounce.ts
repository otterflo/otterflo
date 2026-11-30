// Debounced work per key (contracts/workspace-map.md, "Debounced"): runs once no call has come for
// `quietMs`, and at most `maxWaitMs` after the first call of a burst. Framework-free.

export class KeyedDebounce {
  private readonly pending = new Map<string, { firstAt: number; timer: NodeJS.Timeout }>();

  constructor(
    private readonly work: (key: string) => void,
    private readonly quietMs: number,
    private readonly maxWaitMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** A change for `key`: its work runs after the next quiet spell. */
  touch(key: string): void {
    const current = this.pending.get(key);
    const firstAt = current?.firstAt ?? this.now();
    if (current) clearTimeout(current.timer);
    const wait = Math.max(0, Math.min(this.quietMs, firstAt + this.maxWaitMs - this.now()));
    const timer = setTimeout(() => {
      this.pending.delete(key);
      this.work(key);
    }, wait);
    timer.unref?.();
    this.pending.set(key, { firstAt, timer });
  }

  /** Keys waiting to run. */
  get size(): number {
    return this.pending.size;
  }

  /** Drops everything waiting, without running it. */
  clear(): void {
    for (const { timer } of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
  }
}

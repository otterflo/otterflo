const MINUTE = 60_000;
/** How long to wait before the next look while something is left: longer each time, then once an hour. */
const WAITS_MS = [2 * MINUTE, 5 * MINUTE, 15 * MINUTE, 60 * MINUTE];

/**
 * Work that an update left to do, in the background: once a moment after the start, and again while
 * some of it is left, since storage may still be starting then, or another API instance be at it.
 * `work` returns whether all of it is done.
 */
export class BackgroundPass {
  private timer: NodeJS.Timeout | null = null;
  private current: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly work: () => Promise<boolean>,
    private readonly failed: (error: unknown) => void,
  ) {}

  start(delayMs: number): void {
    this.next(delayMs, 0);
  }

  /** No more looks. Resolves once the one going on is over. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.current;
  }

  private next(delayMs: number, looks: number): void {
    this.timer = setTimeout(() => {
      this.current = this.look(looks);
    }, delayMs);
    this.timer.unref?.();
  }

  private async look(looks: number): Promise<void> {
    let done = false;
    try {
      done = await this.work();
    } catch (error) {
      this.failed(error);
    }
    if (!done && !this.stopped) this.next(WAITS_MS[Math.min(looks, WAITS_MS.length - 1)]!, looks + 1);
  }
}

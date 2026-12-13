/*
 * Rebuilds while someone drags a field: one run at a time, and only the newest request waits
 * behind it, so the model keeps up with the engine's speed instead of queueing every pixel.
 */

export class LatestRun<I, O> {
  private running = false;
  private next: { input: I } | null = null;
  private disposed = false;

  constructor(
    private readonly run: (input: I) => Promise<O>,
    private readonly done: (result: { ok: true; value: O; input: I } | { ok: false; error: unknown; input: I }) => void,
    private readonly busy?: (busy: boolean) => void,
  ) {}

  request(input: I): void {
    if (this.disposed) return;
    if (this.running) {
      this.next = { input };
      return;
    }
    void this.start(input);
  }

  dispose(): void {
    this.disposed = true;
    this.next = null;
  }

  private async start(input: I): Promise<void> {
    this.running = true;
    this.busy?.(true);
    let current: I | null = input;
    while (current !== null && !this.disposed) {
      const item: I = current;
      try {
        const value = await this.run(item);
        if (!this.disposed) this.done({ ok: true, value, input: item });
      } catch (error) {
        if (!this.disposed) this.done({ ok: false, error, input: item });
      }
      current = this.next ? this.next.input : null;
      this.next = null;
    }
    this.running = false;
    if (!this.disposed) this.busy?.(false);
  }
}

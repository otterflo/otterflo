// At most `running` calls draw at once and `waiting` more wait their turn; past that a call is
// turned away at once (503), so a burst can't pile up behind a slow browser.

export class Busy extends Error {
  constructor() {
    super('The renderer is busy. Try again shortly.');
  }
}

export class Limiter {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(
    readonly running: number,
    readonly waiting: number,
  ) {}

  get load(): { active: number; waiting: number } {
    return { active: this.active, waiting: this.queue.length };
  }

  /** Runs `work` when a slot is free. Throws Busy when the queue is full, and gives up waiting when `signal` aborts. */
  async run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.active < this.running) {
      this.active += 1;
    } else {
      if (this.queue.length >= this.waiting) throw new Busy();
      // A finishing call hands its slot straight to the first one waiting, so none is taken twice.
      await new Promise<void>((resolve, reject) => {
        const turn = () => {
          signal?.removeEventListener('abort', giveUp);
          resolve();
        };
        const giveUp = () => {
          const at = this.queue.indexOf(turn);
          if (at >= 0) this.queue.splice(at, 1);
          reject(signal?.reason ?? new Error('aborted'));
        };
        if (signal?.aborted) return giveUp();
        signal?.addEventListener('abort', giveUp, { once: true });
        this.queue.push(turn);
      });
    }
    try {
      return await work();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active -= 1;
    }
  }
}

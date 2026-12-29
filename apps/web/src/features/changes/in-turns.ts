/* Work that waits for its turn, so that a long list asks for a few things at a time, and only for what someone looks at. */

interface Waiting {
  start(): void;
  isWanted(): boolean;
}

export class Turns {
  #free: number;
  readonly #waiting: Waiting[] = [];

  constructor(atOnce: number) {
    this.#free = atOnce;
  }

  /** Runs `work` when a turn is free and it is wanted, in the order it came. */
  run<T>(work: () => Promise<T>, { signal, isWanted = () => true }: { signal?: AbortSignal; isWanted?: () => boolean } = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const leave = () => {
        this.#waiting.splice(this.#waiting.indexOf(waiting), 1);
        reject(signal!.reason);
      };
      const waiting: Waiting = {
        isWanted,
        start: () => {
          signal?.removeEventListener("abort", leave);
          this.#free -= 1;
          void (async () => work())().then(resolve, reject).finally(() => {
            this.#free += 1;
            this.look();
          });
        },
      };
      this.#waiting.push(waiting);
      signal?.addEventListener("abort", leave, { once: true });
      this.look();
    });
  }

  /** Starts what waits. To call when something may be wanted that wasn't before. */
  look(): void {
    while (this.#free > 0) {
      const next = this.#waiting.findIndex((each) => each.isWanted());
      if (next === -1) return;
      this.#waiting.splice(next, 1)[0]!.start();
    }
  }
}

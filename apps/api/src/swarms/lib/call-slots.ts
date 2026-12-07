// How many calls are at work at once, per key, in this API instance: the helper tools' caps on calls
// that take a tree's lock (contracts/agent-swarms.md, "Errors", `busy`). A call past the cap is
// turned away at once rather than kept waiting, so waiting never holds a database connection.
// Framework-free.

export class CallSlots {
  private readonly held = new Map<string, number>();

  constructor(readonly size: number) {}

  /** A slot for `key`, as the function that gives it back (safe to call twice), or null when `size` are at work. */
  take(key: string): (() => void) | null {
    const count = this.held.get(key) ?? 0;
    if (count >= this.size) return null;
    this.held.set(key, count + 1);
    let given = false;
    return () => {
      if (given) return;
      given = true;
      const left = (this.held.get(key) ?? 1) - 1;
      if (left > 0) this.held.set(key, left);
      else this.held.delete(key);
    };
  }

  /** How many calls for `key` are at work. */
  atWork(key: string): number {
    return this.held.get(key) ?? 0;
  }
}

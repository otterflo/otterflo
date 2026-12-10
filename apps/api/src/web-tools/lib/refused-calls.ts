// Each caller's refused web calls (contracts/web-tools.md, "Addresses"): a refusal costs nothing in
// the budgets, but it can cost a lookup, so a caller whose calls keep being refused (private or
// unknown addresses, mostly) is turned away at once for a while, before anything is looked up.
// Counted in this API process. Framework-free.

/** Refused calls one caller may make in the window before the next ones are turned away at once. */
export const REFUSED_CALLS_LIMIT = 10;
export const REFUSED_CALLS_WINDOW_MS = 60_000;
/** Callers kept at most: the oldest are forgotten first. */
const CALLERS_MAX = 10_000;

export class RefusedCalls {
  private readonly seen = new Map<string, number[]>();

  constructor(
    private readonly limit = REFUSED_CALLS_LIMIT,
    private readonly windowMs = REFUSED_CALLS_WINDOW_MS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Whether `caller` has used up its refused calls for now. */
  over(caller: string): boolean {
    return this.recent(caller).length >= this.limit;
  }

  /** Counts one refused call of `caller`. */
  note(caller: string): void {
    const times = this.recent(caller);
    times.push(this.now());
    // Most recent last: a caller seen again moves to the end, and the first key is the oldest.
    this.seen.delete(caller);
    this.seen.set(caller, times);
    if (this.seen.size > CALLERS_MAX) this.seen.delete(this.seen.keys().next().value!);
  }

  private recent(caller: string): number[] {
    const since = this.now() - this.windowMs;
    const times = (this.seen.get(caller) ?? []).filter((at) => at > since);
    if (times.length) this.seen.set(caller, times);
    else this.seen.delete(caller);
    return times;
  }
}

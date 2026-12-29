// One page out of several lists, each newest first (contracts/product-api.md, "History", "Pages").
// Each list is read only so far, so a page ends where one of them stopped looking: what is older in
// the others may come after something that list hasn't found yet. Framework-free.

/** A thing in a list: when it happened, and the mark to go on after it. */
export interface Listed<T, M> {
  at: number;
  mark: M;
  item: T;
}

export interface Source<T, M> {
  /** Where its reading began. Null: it had nothing more. */
  from: M | null;
  /** What it found, newest first. */
  found: ReadonlyArray<Listed<T, M>>;
  /** Where it stopped looking, when there may be older ones. Null: it read to its end. */
  stopped: { at: number; mark: M } | null;
}

/** A list with nothing in it, or that isn't asked for. */
export const nothing = <T, M>(): Source<T, M> => ({ from: null, found: [], stopped: null });

export interface Taken<T, M> {
  items: T[];
  /** Where the next page goes on in this list. Null: nowhere. */
  next: M | null;
}

type Sources = Record<string, Source<unknown, unknown>>;
export type Page<S extends Sources> = { [K in keyof S]: S[K] extends Source<infer T, infer M> ? Taken<T, M> : never };

/** The newest things of all the lists together, at most `limit`, and where each goes on. */
export function takePage<S extends Sources>(sources: S, limit: number): Page<S> {
  const names = Object.keys(sources);
  const taken = new Map(names.map((name) => [name, 0]));
  for (let count = 0; count < limit; count += 1) {
    let next: { name: string; at: number } | null = null;
    // The newest place where a list stopped looking: nothing older than it can be taken.
    let stop = -Infinity;
    for (const name of names) {
      const { found, stopped } = sources[name]!;
      const head = found[taken.get(name)!];
      if (head && (!next || head.at > next.at)) next = { name, at: head.at };
      if (!head && stopped) stop = Math.max(stop, stopped.at);
    }
    if (!next || next.at < stop) break;
    taken.set(next.name, taken.get(next.name)! + 1);
  }
  return Object.fromEntries(
    names.map((name) => {
      const { from, found, stopped } = sources[name]!;
      const count = taken.get(name)!;
      const next = count === found.length ? (stopped?.mark ?? null) : count ? found[count - 1]!.mark : from;
      return [name, { items: found.slice(0, count).map((each) => each.item), next }];
    }),
  ) as Page<S>;
}

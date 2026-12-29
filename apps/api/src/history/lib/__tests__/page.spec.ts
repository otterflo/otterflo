import { describe, expect, it } from 'vitest';
import { nothing, type Source, takePage } from '../page.js';

/** A list of things named after their times, newest first; it stopped looking at `stopped`, or read to its end. */
const list = (times: number[], stopped: number | null = null, from = 1000): Source<string, number> => ({
  from,
  found: times.map((at) => ({ at, mark: at, item: `at ${at}` })),
  stopped: stopped === null ? null : { at: stopped, mark: stopped },
});

describe('takePage', () => {
  it('takes the newest of all the lists together', () => {
    expect(takePage({ files: list([90, 70, 50]), turns: list([80, 60]) }, 3)).toEqual({
      files: { items: ['at 90', 'at 70'], next: 70 },
      turns: { items: ['at 80'], next: 80 },
    });
  });

  it('says where a list goes on that nothing was taken from', () => {
    expect(takePage({ files: list([90, 80]), turns: list([10], null, 95) }, 2)).toEqual({ files: { items: ['at 90', 'at 80'], next: null }, turns: { items: [], next: 95 } });
  });

  it('ends where one of them stopped looking: it may find something newer than what the others have left', () => {
    const page = takePage({ files: list([90], 60), turns: list([80, 50]) }, 10);
    expect(page).toEqual({ files: { items: ['at 90'], next: 60 }, turns: { items: ['at 80'], next: 80 } });
  });

  it('ends at the newest of those places when several stopped looking', () => {
    const page = takePage({ files: list([90], 60), turns: list([80], 30), routines: list([65, 50]) }, 10);
    expect(page).toEqual({ files: { items: ['at 90'], next: 60 }, turns: { items: ['at 80'], next: 30 }, routines: { items: ['at 65'], next: 65 } });
  });

  it('can be empty and still go on, never from the same place', () => {
    const page = takePage({ files: list([], 60), turns: list([50], null, 95) }, 10);
    expect(page).toEqual({ files: { items: [], next: 60 }, turns: { items: [], next: 95 } });
    // The next one starts there, and comes to it.
    expect(takePage({ files: list([55], null, 60), turns: list([50], null, 95) }, 10)).toEqual({ files: { items: ['at 55'], next: null }, turns: { items: ['at 50'], next: null } });
  });

  it('has nothing more once every list read to its end and all was taken', () => {
    expect(takePage({ files: list([90]), turns: nothing<string, number>() }, 1)).toEqual({ files: { items: ['at 90'], next: null }, turns: { items: [], next: null } });
    expect(takePage({ files: list([]), turns: list([]) }, 5)).toEqual({ files: { items: [], next: null }, turns: { items: [], next: null } });
  });

  it('gives every item once over any number of pages, in order, whatever the lists’ sizes', () => {
    // Lists that look only so far each time, as the real ones do.
    const all = { files: Array.from({ length: 41 }, (_, index) => 1000 - index * 7), turns: Array.from({ length: 23 }, (_, index) => 990 - index * 11), routines: [500, 499, 498] };
    const read = (times: number[], from: number | null, look: number): Source<string, number> => {
      if (from === null) return nothing();
      const left = times.filter((at) => at < from);
      return { ...list(left.slice(0, look)), from, stopped: left.length > look ? { at: left[look - 1]!, mark: left[look - 1]! } : null };
    };
    for (const [limit, look] of [
      [1, 1],
      [4, 3],
      [10, 4],
      [7, 50],
    ] as const) {
      const seen: number[] = [];
      let from: { files: number | null; turns: number | null; routines: number | null } = { files: 2000, turns: 2000, routines: 2000 };
      for (let pages = 0; from.files !== null || from.turns !== null || from.routines !== null; pages += 1) {
        expect(pages, 'it never ends').toBeLessThan(500);
        const page = takePage({ files: read(all.files, from.files, look), turns: read(all.turns, from.turns, look), routines: read(all.routines, from.routines, look) }, limit);
        const items = [...page.files.items, ...page.turns.items, ...page.routines.items].map((item) => Number(item.slice(3))).sort((a, b) => b - a);
        expect(items.length).toBeLessThanOrEqual(limit);
        seen.push(...items);
        from = { files: page.files.next, turns: page.turns.next, routines: page.routines.next };
      }
      expect(seen, `${limit} a page, ${look} a look`).toEqual([...all.files, ...all.turns, ...all.routines].sort((a, b) => b - a));
    }
  });
});

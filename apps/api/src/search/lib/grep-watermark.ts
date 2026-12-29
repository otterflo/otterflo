// The search index's watermark for grep (contracts/search.md, "grep_files and the index"): the
// change event up to which every event of a workspace has been applied. grep reads every file
// changed after it straight from storage, so a file saved a moment ago is found before its event
// is applied. Framework-free.
//
// Events of a workspace arrive in order, but one that fails is retried later while the next ones
// are applied: those are kept as ranges until the gap fills, so the mark never passes an event
// that isn't applied.

/** Events applied after a gap: `[first, last]` ranges, in order, apart from each other. */
export type AppliedRanges = Array<[number, number]>;

export interface Watermark {
  /** Every event up to this one is applied; null before a backfill sets the first. */
  seq: number | null;
  done: AppliedRanges;
}

/** Ranges kept at most. A gap with more behind it holds the mark until a backfill. */
export const MAX_RANGES = 1_000;

function merge(ranges: AppliedRanges): AppliedRanges {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: AppliedRanges = [];
  for (const [first, last] of sorted) {
    const prev = out.at(-1);
    if (prev && first <= prev[1] + 1) prev[1] = Math.max(prev[1], last);
    else out.push([first, last]);
  }
  return out;
}

/** The mark moved up through the ranges that now follow it without a gap. */
function settle(mark: Watermark, maxRanges: number): Watermark {
  let { seq } = mark;
  let done = merge(mark.done);
  if (seq !== null) {
    done = done.filter(([, last]) => last > seq!);
    while (done.length && done[0]![0] <= seq + 1) {
      seq = Math.max(seq, done[0]![1]);
      done.shift();
    }
  }
  // Too many gaps: before the first mark, the latest matter; after, the earliest.
  if (done.length > maxRanges) done = seq === null ? done.slice(-maxRanges) : done.slice(0, maxRanges);
  return { seq, done };
}

/** These events are applied. */
export function addApplied(mark: Watermark, seqs: number[], maxRanges = MAX_RANGES): Watermark {
  const valid = seqs.filter((seq) => Number.isSafeInteger(seq) && seq >= 1);
  return settle({ seq: mark.seq, done: [...mark.done, ...valid.map((seq): [number, number] => [seq, seq])] }, maxRanges);
}

/** Whether this event is applied. */
export function isApplied(mark: Watermark, seq: number): boolean {
  return (mark.seq !== null && seq <= mark.seq) || mark.done.some(([first, last]) => first <= seq && seq <= last);
}

/**
 * A backfill read the tree at `cursor`: once it has indexed every file, every event up to the
 * cursor is in the index. `start` sets the mark only when there is none yet (the backfill
 * hasn't finished: what it covers is only usable after `index_version` says so); finishing
 * raises it.
 */
export function floorAt(mark: Watermark, cursor: number, when: 'start' | 'finish', maxRanges = MAX_RANGES): Watermark {
  if (!Number.isSafeInteger(cursor) || cursor < 0) return mark;
  const seq = when === 'start' ? (mark.seq ?? cursor) : Math.max(mark.seq ?? cursor, cursor);
  return settle({ seq, done: mark.done }, maxRanges);
}

/** A stored `grep_done` value, read defensively. */
export function rangesOf(value: unknown): AppliedRanges {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (range): range is [number, number] =>
      Array.isArray(range) && range.length === 2 && Number.isSafeInteger(range[0]) && Number.isSafeInteger(range[1]) && range[0] <= range[1],
  );
}

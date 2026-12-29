import { describe, expect, it } from 'vitest';
import { addApplied, floorAt, isApplied, rangesOf } from '../grep-watermark.js';

describe("grep's watermark", () => {
  it('moves up through events applied in order', () => {
    expect(addApplied({ seq: 10, done: [] }, [11, 12, 13])).toEqual({ seq: 13, done: [] });
    // Old and repeated events change nothing.
    expect(addApplied({ seq: 10, done: [] }, [3, 10, 10])).toEqual({ seq: 10, done: [] });
  });

  it('stops at an event not applied yet, and moves on once it is', () => {
    const gap = addApplied({ seq: 10, done: [] }, [12, 13, 15]);
    expect(gap).toEqual({ seq: 10, done: [[12, 13], [15, 15]] });
    expect(addApplied(gap, [11])).toEqual({ seq: 13, done: [[15, 15]] });
    expect(addApplied(addApplied(gap, [11]), [14])).toEqual({ seq: 15, done: [] });
  });

  it('keeps what is applied before the first backfill, and sets the mark from its tree', () => {
    const early = addApplied({ seq: null, done: [] }, [5, 6, 8, 9]);
    expect(early).toEqual({ seq: null, done: [[5, 6], [8, 9]] });
    // The backfill read the tree at 7: 8 and 9 follow it.
    expect(floorAt(early, 7, 'start')).toEqual({ seq: 9, done: [] });
    // A later start doesn't move a mark that exists; finishing raises it.
    expect(floorAt({ seq: 4, done: [[9, 9]] }, 8, 'start')).toEqual({ seq: 4, done: [[9, 9]] });
    expect(floorAt({ seq: 4, done: [[9, 9]] }, 8, 'finish')).toEqual({ seq: 9, done: [] });
    expect(floorAt({ seq: 20, done: [] }, 8, 'finish')).toEqual({ seq: 20, done: [] });
  });

  it('holds a bounded number of gaps', () => {
    expect(addApplied({ seq: 0, done: [] }, [3, 5, 7, 9], 2)).toEqual({ seq: 0, done: [[3, 3], [5, 5]] });
    expect(addApplied({ seq: null, done: [] }, [3, 5, 7, 9], 2)).toEqual({ seq: null, done: [[7, 7], [9, 9]] });
  });

  it('says whether an event is applied, before the mark or in a range after a gap', () => {
    const mark = addApplied({ seq: 10, done: [] }, [12, 13]);
    expect([1, 10, 11, 12, 13, 14].filter((seq) => isApplied(mark, seq))).toEqual([1, 10, 12, 13]);
    // Before the first backfill, only what was seen counts.
    expect([4, 5, 6, 7].filter((seq) => isApplied({ seq: null, done: [[5, 6]] }, seq))).toEqual([5, 6]);
  });

  it('reads stored ranges defensively', () => {
    expect(rangesOf([[1, 2], [5, 4], 'x', [3]])).toEqual([[1, 2]]);
    expect(rangesOf(null)).toEqual([]);
  });
});

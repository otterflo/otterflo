import { describe, expect, it } from 'vitest';
import type { RunFileChanges } from '../../../runs/lib/run-types.js';
import { type FileReviewState, reviewState } from '../review-state.js';

const changes = (files: Array<{ nodeId: string; version: number }>): RunFileChanges => ({
  files: files.map((file, i) => ({ path: `/General/${i}.md`, nodeId: file.nodeId, version: file.version, baseVersion: file.version - 1, added: 1, removed: 0 })),
  missing: [],
  added: files.length,
  removed: 0,
  countedAt: '2026-11-23T10:00:00.000Z',
});
const at = (minute: number) => new Date(Date.UTC(2026, 10, 23, 10, minute));

describe('reviewState', () => {
  it('counts the files kept and rewound at the run version or later', () => {
    const run = { changedFiles: ['/General/0.md', '/General/1.md', '/General/2.md'], fileChanges: changes([{ nodeId: 'a', version: 3 }, { nodeId: 'b', version: 2 }, { nodeId: 'c', version: 5 }]), reviewDoneAt: null };
    const reviews = new Map<string, FileReviewState>([
      ['a', { version: 3, decision: 'kept', decidedAt: at(1) }],
      // A later version reviewed counts too.
      ['b', { version: 4, decision: 'rewound', decidedAt: at(2) }],
      // An older version reviewed doesn't count for this run.
      ['c', { version: 4, decision: 'kept', decidedAt: at(3) }],
    ]);
    expect(reviewState(run, reviews)).toEqual({ files: 3, kept: 1, rewound: 1, reviewedAt: null, handledAt: null });
  });

  it('is handled once every file is reviewed, or when marked done, whichever came first', () => {
    const run = { changedFiles: ['/General/0.md', '/General/1.md'], fileChanges: changes([{ nodeId: 'a', version: 1 }, { nodeId: 'b', version: 1 }]), reviewDoneAt: null };
    const reviews = new Map<string, FileReviewState>([
      ['a', { version: 1, decision: 'kept', decidedAt: at(5) }],
      ['b', { version: 1, decision: 'kept', decidedAt: at(9) }],
    ]);
    expect(reviewState(run, reviews)).toMatchObject({ kept: 2, rewound: 0, reviewedAt: at(9), handledAt: at(9) });
    expect(reviewState({ ...run, reviewDoneAt: at(7) }, reviews)).toMatchObject({ reviewedAt: at(9), handledAt: at(7) });
    expect(reviewState({ ...run, reviewDoneAt: at(12) }, reviews)).toMatchObject({ handledAt: at(9) });
    expect(reviewState({ ...run, reviewDoneAt: at(12) }, new Map())).toMatchObject({ kept: 0, reviewedAt: null, handledAt: at(12) });
  });

  it("knows no outcome until the run's changes are counted, and a file it couldn't find keeps the review open", () => {
    expect(reviewState({ changedFiles: ['/General/a.md'], fileChanges: null, reviewDoneAt: null }, new Map())).toEqual({
      files: 1,
      kept: null,
      rewound: null,
      reviewedAt: null,
      handledAt: null,
    });
    const counted = { ...changes([{ nodeId: 'a', version: 1 }]), missing: ['/General/gone.md'] };
    const run = { changedFiles: ['/General/0.md', '/General/gone.md'], fileChanges: counted, reviewDoneAt: null };
    expect(reviewState(run, new Map([['a', { version: 1, decision: 'kept' as const, decidedAt: at(1) }]]))).toMatchObject({ files: 2, kept: 1, reviewedAt: null });
  });
});

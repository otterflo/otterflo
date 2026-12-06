import { describe, expect, it } from 'vitest';
import type { FileReviewState } from '../../../inbox/lib/review-state.js';
import type { RunFileChanges } from '../../../runs/lib/run-types.js';
import { runHomeState } from '../run-state.js';

const changes = (versions: Record<string, number>): RunFileChanges => ({
  files: Object.entries(versions).map(([nodeId, version]) => ({ path: `/General/${nodeId}.md`, nodeId, version, baseVersion: version - 1, added: 1, removed: 0 })),
  missing: [],
  added: 1,
  removed: 0,
  countedAt: '2026-12-06T10:00:00.000Z',
});
const decided = new Date('2026-12-06T11:00:00.000Z');
const review = (version: number, decision: 'kept' | 'rewound'): FileReviewState => ({ version, decision, decidedAt: decided });
const ended = { status: 'finished' as const, changedFiles: ['/General/a.md', '/General/b.md'], fileChanges: changes({ a: 2, b: 3 }), reviewDoneAt: null };

describe('runHomeState', () => {
  it('is working while queued or running, and waiting while it waits for its person', () => {
    expect(runHomeState({ ...ended, status: 'queued', fileChanges: null }, new Map())).toBe('working');
    expect(runHomeState({ ...ended, status: 'running', fileChanges: null }, new Map())).toBe('working');
    expect(runHomeState({ ...ended, status: 'waiting_approval', fileChanges: null }, new Map())).toBe('waiting');
  });

  it('is open until its person kept or rewound every file, or marked it done', () => {
    expect(runHomeState(ended, new Map())).toBe('open');
    expect(runHomeState(ended, new Map([['a', review(2, 'kept')]]))).toBe('open');
    // Not counted yet: still open.
    expect(runHomeState({ ...ended, fileChanges: null }, new Map())).toBe('open');
  });

  it('says how the review ended', () => {
    expect(runHomeState(ended, new Map([['a', review(2, 'kept')], ['b', review(3, 'kept')]]))).toBe('kept');
    expect(runHomeState(ended, new Map([['a', review(2, 'rewound')], ['b', review(4, 'rewound')]]))).toBe('rewound');
    expect(runHomeState(ended, new Map([['a', review(2, 'kept')], ['b', review(3, 'rewound')]]))).toBe('reviewed');
    expect(runHomeState({ ...ended, reviewDoneAt: decided }, new Map())).toBe('reviewed');
    // A failed or stopped run's changes are reviewed the same way.
    expect(runHomeState({ ...ended, status: 'stopped' }, new Map())).toBe('open');
  });

  it('has none for a run that ended with nothing to review', () => {
    expect(runHomeState({ ...ended, changedFiles: [], fileChanges: null }, new Map())).toBeNull();
  });
});

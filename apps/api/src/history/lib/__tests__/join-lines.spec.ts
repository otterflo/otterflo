import { describe, expect, it } from 'vitest';
import type { ChangeEvent, ChangeKind } from '../../../files-home/lib/changes.js';
import { JOIN_WITHIN_MS, joinLines, joins, kindOf, startedAt, versionsOf } from '../join-lines.js';

const GENERAL = '11111111-1111-4111-8111-111111111111';
const DESIGN = '22222222-2222-4222-8222-222222222222';
const ALEX = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RUN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER_RUN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const NINE = Date.parse('2026-12-06T09:00:00.000Z');
const minutes = (count: number) => new Date(NINE + count * 60_000).toISOString();
const by = (userId: string, more: Partial<ChangeEvent['by']> = {}): ChangeEvent['by'] => ({ userId, name: 'A person', agent: null, runId: null, device: null, ...more });
const agent = (userId: string, runId: string | null = RUN) => by(userId, { agent: { id: 'otterflo-agent', name: 'Otterflo' }, runId });

/** A line about one file, `at` minutes after nine. Its `seq` is that minute too, unless given. */
function line(kind: ChangeKind, at: number, patch: Partial<ChangeEvent> = {}): ChangeEvent {
  return {
    seq: at,
    nodeId: 'plan',
    rootId: GENERAL,
    fromRootId: null,
    parentId: GENERAL,
    kind,
    nodeKind: 'file',
    name: 'plan.md',
    path: '/General/plan.md',
    version: 5,
    size: 10,
    mediaType: 'text/markdown',
    by: by(SAM),
    at: minutes(at),
    ...patch,
  };
}

/** The changes a log makes, given oldest first as it happens: each as its kind and its first and last line's `seq`, newest first. */
const told = (...log: ChangeEvent[]) => joinLines([...log].reverse()).map((change) => [kindOf(change), change.oldest.seq, change.newest.seq]);

describe('joinLines', () => {
  it('makes 200 saves in five minutes by one person one change', () => {
    const saves = Array.from({ length: 200 }, (_, index) => line('update', index, { version: index + 2, at: new Date(NINE + index * 1500).toISOString() }));
    const [change, ...more] = joinLines(saves.reverse());
    expect(more).toEqual([]);
    expect(versionsOf(change!, null)).toEqual({ fromVersion: 1, version: 201 });
    expect([startedAt(change!), change!.newest.at]).toEqual([minutes(0), new Date(NINE + 199 * 1500).toISOString()]);
  });

  it('goes on while no two saves are more than 30 minutes apart, however long it takes in all', () => {
    expect(told(line('update', 1), line('update', 31), line('update', 61))).toEqual([['update', 1, 61]]);
    expect(told(line('update', 1), line('update', 32))).toEqual([
      ['update', 32, 32],
      ['update', 1, 1],
    ]);
    expect(JOIN_WITHIN_MS).toBe(30 * 60_000);
  });

  it('keeps two people who take turns on one file apart', () => {
    expect(told(line('update', 1), line('update', 2, { by: by(ALEX) }), line('update', 3), line('update', 4))).toEqual([
      ['update', 3, 4],
      ['update', 2, 2],
      ['update', 1, 1],
    ]);
  });

  it('keeps a person and their agent apart, two runs, and two devices', () => {
    expect(told(line('update', 1), line('update', 2, { by: agent(SAM) }), line('update', 3))).toHaveLength(3);
    // An agent outside a run, as with an API key.
    expect(told(line('update', 1), line('update', 2, { by: agent(SAM, null) }), line('update', 3))).toHaveLength(3);
    expect(told(line('update', 1, { by: agent(SAM) }), line('update', 2, { by: agent(SAM) }), line('update', 3, { by: agent(SAM, OTHER_RUN) }))).toEqual([
      ['update', 3, 3],
      ['update', 1, 2],
    ]);
    expect(told(line('update', 1), line('update', 2, { by: by(SAM, { device: "Sam's Mac" }) }))).toHaveLength(2);
  });

  it('gives a rename, a move, a delete and a restore a change of their own, in the middle of edits too', () => {
    for (const kind of ['rename', 'move', 'delete', 'restore'] as const) {
      expect(told(line('update', 1), line(kind, 2), line('update', 3), line('update', 4)), kind).toEqual([
        ['update', 3, 4],
        [kind, 2, 2],
        ['update', 1, 1],
      ]);
      expect(told(line(kind, 1), line(kind, 2)), kind).toHaveLength(2);
    }
  });

  it('counts a file made, saved, renamed, moved and deleted in one run as four changes', () => {
    const run = { by: agent(SAM) };
    expect(told(line('create', 1, run), line('update', 2, run), line('rename', 3, run), line('move', 4, run), line('delete', 5, run))).toEqual([
      ['delete', 5, 5],
      ['move', 4, 4],
      ['rename', 3, 3],
      ['create', 1, 2],
    ]);
  });

  it('never joins a save to one made where the file was before', () => {
    // Its folder moved into another share root: there is a line for the folder, and none for the file.
    expect(told(line('update', 1), line('update', 2, { rootId: DESIGN }))).toHaveLength(2);
  });

  it('keeps files apart, and the changes in the order of their newest lines', () => {
    const log = [line('update', 1), line('update', 2, { nodeId: 'budget' }), line('update', 3), line('create', 4, { nodeId: 'notes' }), line('update', 5, { nodeId: 'budget' })];
    expect(joinLines([...log].reverse()).map((change) => [change.newest.nodeId, change.oldest.seq, change.newest.seq])).toEqual([
      ['budget', 2, 5],
      ['notes', 4, 4],
      ['plan', 1, 3],
    ]);
  });

  it('runs over midnight and over the hour a clock changes as over any other', () => {
    const save = (seq: number, at: string) => line('update', seq, { at });
    expect(told(save(1, '2026-12-05T23:50:00.000Z'), save(2, '2026-12-06T00:10:00.000Z'))).toEqual([['update', 1, 2]]);
    // New York sets its clocks back on November 1, 2026, at 06:00 UTC: 1:50 AM comes twice, an hour apart.
    expect(told(save(1, '2026-11-01T05:50:00.000Z'), save(2, '2026-11-01T06:50:00.000Z'))).toHaveLength(2);
    expect(told(save(1, '2026-11-01T05:50:00.000Z'), save(2, '2026-11-01T06:10:00.000Z'))).toEqual([['update', 1, 2]]);
  });

  it('copes with a server clock that was set back', () => {
    const [slightly] = joinLines([line('update', 2, { at: minutes(8) }), line('update', 1, { at: minutes(10) })]);
    expect([slightly!.oldest.seq, startedAt(slightly!)]).toEqual([1, minutes(8)]);
    expect(told(line('update', 1, { at: minutes(100) }), line('update', 2, { at: minutes(10) }))).toHaveLength(2);
  });

  it('asks only the newer line whether it goes on', () => {
    expect(joins(line('update', 2), line('create', 1))).toBe(true);
    expect(joins(line('create', 2), line('update', 1))).toBe(false);
    expect(joins(line('update', 2), line('delete', 1))).toBe(false);
  });
});

describe('versionsOf', () => {
  const one = (each: ChangeEvent) => ({ newest: each, oldest: each });

  it('says from which version to which', () => {
    expect(versionsOf({ newest: line('update', 3, { version: 7 }), oldest: line('update', 1, { version: 5 }) }, line('update', 0, { version: 4 }))).toEqual({ fromVersion: 4, version: 7 });
    expect(versionsOf(one(line('update', 1, { version: 5 })), null)).toEqual({ fromVersion: 4, version: 5 });
  });

  it('has no version before a file that was made here, however often it was saved since', () => {
    expect(versionsOf(one(line('create', 1, { version: 1 })), null)).toEqual({ fromVersion: null, version: 1 });
    expect(versionsOf({ newest: line('update', 3, { version: 4 }), oldest: line('create', 1, { version: 1 }) }, null)).toEqual({ fromVersion: null, version: 4 });
    expect(versionsOf(one(line('update', 1, { version: 1 })), null)).toEqual({ fromVersion: null, version: 1 });
  });

  it('tells an older version put back from a deleted file brought back', () => {
    expect(versionsOf(one(line('restore', 3, { version: 8 })), line('update', 2, { version: 7 }))).toEqual({ fromVersion: 7, version: 8 });
    expect(versionsOf(one(line('restore', 3, { version: 7 })), line('delete', 2, { version: 7 }))).toEqual({ fromVersion: 7, version: 7 });
  });

  it('has none for what saves none, nor for one the log has no number for', () => {
    for (const kind of ['rename', 'move', 'delete'] as const) expect(versionsOf(one(line(kind, 1)), null), kind).toEqual({ fromVersion: null, version: null });
    for (const kind of ['create', 'restore', 'delete'] as const) {
      expect(versionsOf(one(line(kind, 1, { nodeKind: 'folder', version: null })), line('delete', 0, { nodeKind: 'folder', version: null })), kind).toEqual({ fromVersion: null, version: null });
    }
    expect(versionsOf(one(line('update', 1, { version: null })), null)).toEqual({ fromVersion: null, version: null });
    expect(versionsOf({ newest: line('update', 2, { version: 6 }), oldest: line('update', 1, { version: null }) }, null)).toEqual({ fromVersion: null, version: 6 });
  });
});

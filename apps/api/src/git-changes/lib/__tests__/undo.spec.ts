import { describe, expect, it } from 'vitest';
import { currentUndo, patchWhole, type UndoFacts, undoAbility, undoMode, undoRefusal, worse } from '../undo.js';

const facts = (over: Partial<UndoFacts> = {}, turn: Partial<UndoFacts['turn']> = {}): UndoFacts => ({
  isPerson: true,
  personName: 'Alex Morgan',
  conversationWorks: false,
  undo: null,
  maybePartlyPushed: false,
  copyKept: true,
  ...over,
  turn: {
    files: [{ path: 'a.ts', oldPath: null, status: 'modified', additions: 1, deletions: 1, binary: false, generated: false, omitted: null, oldSha: null, newSha: null, mode: null }],
    moreFiles: { count: 0, additions: 0, deletions: 0 },
    commitCount: 1,
    startClean: true,
    pushed: false,
    patchKept: true,
    ...turn,
  },
});

describe('undo rules', () => {
  it('drops a turn not pushed and reverts a pushed or partly pushed one', () => {
    expect(undoMode(facts())).toBe('drop');
    expect(undoMode(facts({}, { pushed: true }))).toBe('revert');
    expect(undoMode(facts({ maybePartlyPushed: true }))).toBe('revert');
  });

  it('refuses in the order the screens explain', () => {
    expect(undoRefusal(facts({ isPerson: false }))).toEqual({ code: 'forbidden', message: "Only Alex Morgan can undo their run's changes." });
    expect(undoRefusal(facts({ undo: { state: 'done' } }))?.code).toBe('already_undone');
    // A failed undo doesn't count: try again.
    expect(undoRefusal(facts({ undo: { state: 'failed' } }))).toBeNull();
    expect(undoRefusal(facts({}, { files: [], commitCount: 0 }))?.code).toBe('nothing_to_undo');
    expect(undoRefusal(facts({ conversationWorks: true }))).toMatchObject({ code: 'run_active', message: 'Wait for the run to finish, or stop it, then undo.' });
    expect(undoRefusal(facts({ copyKept: false }))).toMatchObject({ code: 'undo_unavailable', reason: 'not_kept' });
    // A pushed turn doesn't need the copy.
    expect(undoRefusal(facts({ copyKept: false }, { pushed: true }))).toBeNull();
  });

  it('reverts a turn that started unclean only from a whole kept patch', () => {
    expect(undoRefusal(facts({}, { pushed: true, startClean: false }))).toBeNull();
    const lock = { path: 'yarn.lock', oldPath: null, status: 'modified' as const, additions: 3, deletions: 1, binary: false, generated: true, omitted: 'lock' as const, oldSha: null, newSha: null, mode: null };
    expect(undoRefusal(facts({}, { pushed: true, startClean: false, files: [lock] }))).toMatchObject({ code: 'undo_unavailable', reason: 'not_kept' });
    expect(patchWhole(facts({}, { patchKept: false }).turn)).toBe(false);
    expect(patchWhole(facts({}, { moreFiles: { count: 1, additions: 1, deletions: 0 } }).turn)).toBe(false);
  });

  it('says what the caller may do', () => {
    expect(undoAbility(facts())).toEqual({ allowed: true, mode: 'drop', reason: null });
    expect(undoAbility(facts({ isPerson: false }))).toEqual({ allowed: false, mode: null, reason: "Only Alex Morgan can undo their run's changes." });
    expect(undoAbility(facts({ conversationWorks: true }, { pushed: true }))).toEqual({ allowed: false, mode: 'revert', reason: 'Wait for the run to finish, or stop it, then undo.' });
  });

  it('takes the worse of a revert and its drop', () => {
    expect(worse('done', 'done')).toBe('done');
    expect(worse('done', 'conflict')).toBe('conflict');
    expect(worse('done', 'moot')).toBe('done');
    expect(worse('conflict', 'failed')).toBe('failed');
  });

  it('counts the newest undo that didn’t fail', () => {
    const at = (s: number) => new Date(2026, 11, 17, 10, 0, s);
    expect(currentUndo([{ state: 'failed' as const, createdAt: at(3) }, { state: 'done' as const, createdAt: at(1) }])?.state).toBe('done');
    expect(currentUndo([{ state: 'failed' as const, createdAt: at(1) }, { state: 'failed' as const, createdAt: at(2) }])?.createdAt).toEqual(at(2));
    expect(currentUndo([])).toBeNull();
  });
});

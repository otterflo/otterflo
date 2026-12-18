// Undo this turn's rules and words (contracts/git-changes.md, "Undo this turn"). Framework-free.
import type { KeptFile, MoreFiles, TurnUndoView, UndoAbility, UndoMode, UndoState } from './change-types.js';

export const UNDO_WORDS = {
  notPerson: (name: string) => `Only ${name} can undo their run's changes.`,
  runActive: 'Wait for the run to finish, or stop it, then undo.',
  alreadyUndone: 'This turn was undone already. To bring its changes back, ask the agent.',
  nothingToUndo: 'This turn changed nothing to undo.',
  copyGone: 'These changes were never pushed, and the copy that held them is gone.',
  notWhole: "These changes weren't kept whole, so they can't be undone here. Ask the agent to undo them.",
  noRunner: "Otterflo couldn't undo this now. Try again in a minute.",
  failed: "Otterflo couldn't undo this now. Try again in a minute.",
} as const;

/** How bad an undo's outcome is: a partly pushed turn's undo takes the worse of its revert and its drop. */
const BADNESS: Record<UndoState, number> = { done: 0, moot: 1, pending: 2, conflict: 3, failed: 4 };

/** The worse of two outcomes. A revert done with the rest moot is done: what GitHub had is reversed. */
export function worse(a: UndoState, b: UndoState): UndoState {
  if ((a === 'done' && b === 'moot') || (a === 'moot' && b === 'done')) return 'done';
  return BADNESS[a] >= BADNESS[b] ? a : b;
}

export interface UndoRowLike {
  id: string;
  mode: UndoMode;
  state: UndoState;
  sha: string | null;
  conflictFiles: string[];
  message: string | null;
  requestedBy: string | null;
  createdAt: Date;
  settledAt: Date | null;
}

export function undoView(row: UndoRowLike, byName: string): TurnUndoView {
  return {
    id: row.id,
    mode: row.mode,
    state: row.state,
    sha: row.sha,
    conflictFiles: row.conflictFiles ?? [],
    message: row.message,
    by: { userId: row.requestedBy ?? '', name: byName },
    at: row.createdAt.toISOString(),
    settledAt: row.settledAt ? row.settledAt.toISOString() : null,
  };
}

/** A turn's undo as it stands: the newest that didn't fail, else the newest that did. */
export function currentUndo<T extends Pick<UndoRowLike, 'state' | 'createdAt'>>(rows: readonly T[]): T | null {
  const sorted = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return sorted.find((row) => row.state !== 'failed') ?? sorted[0] ?? null;
}

export interface UndoFacts {
  /** The caller is the run's person, signed in (not a key or a run token). */
  isPerson: boolean;
  personName: string;
  /** A run going in the conversation, for the person. */
  conversationWorks: boolean;
  /** The turn's undo that counts, if any. */
  undo: Pick<UndoRowLike, 'state'> | null;
  turn: { files: readonly KeptFile[]; moreFiles: MoreFiles; commitCount: number; startClean: boolean; pushed: boolean; patchKept: boolean };
  /** GitHub may have part of a turn not marked pushed: the agent pushed during it. */
  maybePartlyPushed: boolean;
  /** The checkout that holds an unpushed turn is still there: its session is live. */
  copyKept: boolean;
}

/** The mode an undo of this turn takes now. */
export function undoMode(facts: Pick<UndoFacts, 'turn' | 'maybePartlyPushed'>): UndoMode {
  return facts.turn.pushed || facts.maybePartlyPushed ? 'revert' : 'drop';
}

/** Whether every file's text is kept (no binary, collapsed or left-out file), so a turn that started unclean can be reversed from it. */
export function patchWhole(turn: UndoFacts['turn']): boolean {
  return turn.patchKept && turn.moreFiles.count === 0 && turn.files.every((file) => file.omitted === null);
}

/** Why the caller can't undo, as `409`/`403` codes and words; null when they can. */
export function undoRefusal(facts: UndoFacts): { code: 'forbidden' | 'run_active' | 'already_undone' | 'nothing_to_undo' | 'undo_unavailable'; message: string; reason?: 'not_kept' } | null {
  if (!facts.isPerson) return { code: 'forbidden', message: UNDO_WORDS.notPerson(facts.personName) };
  if (facts.undo && facts.undo.state !== 'failed') return { code: 'already_undone', message: UNDO_WORDS.alreadyUndone };
  if (!facts.turn.files.length && !facts.turn.moreFiles.count && !facts.turn.commitCount) return { code: 'nothing_to_undo', message: UNDO_WORDS.nothingToUndo };
  if (facts.conversationWorks) return { code: 'run_active', message: UNDO_WORDS.runActive };
  const mode = undoMode(facts);
  if (mode === 'drop' && !facts.copyKept) return { code: 'undo_unavailable', message: UNDO_WORDS.copyGone, reason: 'not_kept' };
  if (mode === 'revert' && !facts.turn.startClean && !patchWhole(facts.turn)) return { code: 'undo_unavailable', message: UNDO_WORDS.notWhole, reason: 'not_kept' };
  return null;
}

/** UndoAbility for the caller (contracts/git-changes.md, "TurnInfo"). */
export function undoAbility(facts: UndoFacts): UndoAbility {
  const refusal = undoRefusal(facts);
  if (!refusal) return { allowed: true, mode: undoMode(facts), reason: null };
  return { allowed: false, mode: refusal.code === 'forbidden' || refusal.code === 'already_undone' ? null : undoMode(facts), reason: refusal.message };
}

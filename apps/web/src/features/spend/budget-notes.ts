import type { Budget } from "./api";
import { currentMonth, resetsOn } from "./money";
import { askerPossessive, type AskInput, type BudgetRefusal } from "./requests";

/*
 * The note a chat keeps above its composer after a monthly budget refused a message's run (W44 ·
 * run stopped mid-way, "…'s budget is spent until Dec 1. You can still write here; a new agent
 * run needs an OK."). It stays until the person asks to go over (./ask.tsx's flow), dismisses
 * it, or the budget lets runs start again: the month turned, it was raised, or it is gone.
 * Kept per chat for the session, in memory.
 */

export interface BudgetNote {
  refusal: BudgetRefusal;
  /** The refused start, as Ask to go over sends it. */
  input: AskInput;
}

type Listener = () => void;

/** The notes of a workspace's chats, by chat id. */
export function createBudgetNotes() {
  const notes = new Map<string, BudgetNote>();
  const listeners = new Set<Listener>();
  let version = 0;
  const changed = () => {
    version++;
    for (const listener of listeners) listener();
  };
  return {
    get: (chatId: string | null | undefined): BudgetNote | null => (chatId ? (notes.get(chatId) ?? null) : null),
    set(chatId: string, note: BudgetNote) {
      notes.set(chatId, note);
      changed();
    },
    clear(chatId: string) {
      if (notes.delete(chatId)) changed();
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getVersion: () => version,
  };
}

export type BudgetNotes = ReturnType<typeof createBudgetNotes>;

const byWorkspace = new Map<string, BudgetNotes>();

/** The notes of one workspace's chats, the same store wherever the chat shows. */
export function budgetNotes(workspaceId: string): BudgetNotes {
  let notes = byWorkspace.get(workspaceId);
  if (!notes) {
    notes = createBudgetNotes();
    byWorkspace.set(workspaceId, notes);
  }
  return notes;
}

/**
 * Whether the budget that refused the run lets runs start again: the month turned, it was raised
 * or spending fell below its limit, or it is no longer among the budgets that charge the person.
 * `budgets` is undefined while they haven't loaded: the note stays.
 */
export function budgetAllowsRuns(note: BudgetNote, budgets: readonly Budget[] | undefined, now: Date = new Date()): boolean {
  if (note.refusal.month && currentMonth(now) !== note.refusal.month) return true;
  if (!budgets) return false;
  const budget = budgets.find((item) => item.id === note.refusal.budget.id);
  if (!budget) return true;
  if (budget.month && budget.month !== note.refusal.month) return true;
  return budget.spentCents + budget.heldCents < budget.limitCents + budget.raisedCents;
}

/** "Marketing's budget is spent until Dec 1. You can still write here; a new agent run needs an owner or admin's OK." */
export function budgetNoteText(note: BudgetNote): string {
  const owner = askerPossessive(note.refusal.budget);
  const until = resetsOn(note.refusal.month);
  return `${owner.charAt(0).toUpperCase()}${owner.slice(1)} budget is spent${until ? ` until ${until}` : ""}. You can still write here; a new agent run needs an owner or admin's OK.`;
}

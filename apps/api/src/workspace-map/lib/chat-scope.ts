// Which folders a chat run's map shows (contracts/workspace-map.md, "The run context"): all its
// person can open in a chat only they read; in a chat already shared, only the folders every
// current reader can open, so nothing is hidden from them needlessly. Framework-free.
import type { RootAccess } from './view.js';

/**
 * Where a chat run's map records the folders it showed (contracts/chat-sharing.md, "The workspace
 * map"): a `run_roots` row at seq 0, before any event, as a step named `workspace-map`. A moved run's
 * holds what the run it carries on had used too ("Moved runs"). Storing `run.started` copies it onto
 * that event, so the run's events count it too.
 */
export const MAP_ROOTS_SEQ = 0;
export const MAP_ROOTS_REF = 'workspace-map';

/** What a chat run's map is narrowed to: null for no narrowing (the person's own access applies). */
export interface ChatMapScope {
  shared: boolean;
  only: Set<string> | null;
}

/**
 * The scope of a chat run's map. `readers` are the chat's readers now (its creator and the
 * members it is shared with, each still in the workspace), with what each can open; the run's
 * person counts whether or not they are among them.
 */
export function chatMapScope(personId: string, readers: ReadonlyArray<{ userId: string; access: RootAccess }>): ChatMapScope {
  const others = readers.filter((reader) => reader.userId !== personId);
  if (!others.length) return { shared: false, only: null };
  // Owners and admins open every folder, so they narrow nothing; members narrow to their folders.
  const narrowing = others.filter(({ access }) => !access.all).map(({ access }) => access.roots);
  if (!narrowing.length) return { shared: true, only: null };
  const [first, ...rest] = narrowing;
  return { shared: true, only: new Set([...first!].filter((root) => rest.every((roots) => roots.has(root)))) };
}

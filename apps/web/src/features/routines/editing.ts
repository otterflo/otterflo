import { createInput, draftFromRoutine, rebased, updateInput, type RoutineDraft } from "./form";
import { mergedText } from "./instruction-text";
import type { Routine } from "./types";

/*
 * A routine's settings while a person changes them. An agent, or the same person on another screen, may
 * change the routine meanwhile: the settings go on from how it is now, and keep what was changed in them.
 * Plain functions, tested on their own.
 */

export interface Editing {
  draft: RoutineDraft;
  /** The routine as it was read last; null for a new one. */
  base: Routine | null;
  /** What they started from, with what fills itself in, such as the workspace's agent. */
  start: RoutineDraft;
  /** The person changed something. */
  touched: boolean;
  /** What the instructions said as they began to write in them; null while they haven't. */
  written: string | null;
}

export function edit(base: Routine | null, start: RoutineDraft = draftFromRoutine(base!)): Editing {
  return { draft: start, base, start, touched: false, written: null };
}

/** The person changed something. */
export function change(editing: Editing, patch: Partial<RoutineDraft>): Editing {
  const draft = { ...editing.draft, ...patch };
  const written = editing.written ?? editing.draft.instruction;
  return { ...editing, draft, touched: true, written: draft.instruction === written ? null : written };
}

/** Something filled itself in. Nobody loses anything when it goes again. */
export function settle(editing: Editing, patch: Partial<RoutineDraft>): Editing {
  return { ...editing, draft: { ...editing.draft, ...patch }, start: { ...editing.start, ...patch } };
}

/** The routine changed. Words being written stay as they are under the cursor. */
export function follow(editing: Editing, now: Routine): Editing {
  if (!editing.base) return editing;
  const draft = rebased(editing.draft, editing.base, now);
  return { ...editing, draft, base: now, written: draft.instruction === now.instruction ? null : editing.written };
}

/** What they changed, on top of how the routine is now: instructions written in at two places have both. */
export function onTop({ draft, base, written }: Editing, now: Routine): RoutineDraft {
  if (!base) return draft;
  const next = rebased(draft, base, now);
  return written === null ? next : { ...next, instruction: mergedText(written, draft.instruction, now.instruction) ?? draft.instruction };
}

/** Someone else changed the instructions since the person began to write in them: at other lines, which stay, or at the same ones. */
export function meanwhile({ draft, written }: Editing, now: Pick<Routine, "instruction">): "other lines" | "same lines" | null {
  if (written === null || now.instruction === written) return null;
  return mergedText(written, draft.instruction, now.instruction) === null ? "same lines" : "other lines";
}

/** Whether something is lost when they leave now. */
export function isUnsaved({ draft, base, start, touched }: Editing): boolean {
  if (!touched) return false;
  return base ? Object.keys(updateInput(draft, base)).length > 0 : JSON.stringify(createInput(draft)) !== JSON.stringify(createInput(start));
}

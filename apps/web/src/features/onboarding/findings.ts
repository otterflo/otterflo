/**
 * The lookup's findings on W55: what the person changed, removed and brought back before
 * confirming. Nothing is applied until they confirm; this keeps their changes as a draft over
 * what the lookup found, so "Undo" always has the found value to return to.
 */
import type { Finding, FindingKind, FindingValue } from "./types";

export interface FindingsDraft {
  /** Values the person changed, by finding kind. */
  edits: Readonly<Partial<Record<FindingKind, FindingValue>>>;
  /** Findings the person removed, in the order they removed them. */
  removed: readonly FindingKind[];
}

export const emptyFindingsDraft: FindingsDraft = Object.freeze({ edits: {}, removed: [] });

/** Changes a finding's value. Editing a removed finding brings it back. */
export function editFinding(draft: FindingsDraft, finding: Finding, value: FindingValue): FindingsDraft {
  if (value.kind !== finding.kind) throw new Error(`A ${value.kind} value can't go on the ${finding.kind} finding.`);
  const edits = { ...draft.edits };
  if (sameValue(value, finding.value)) delete edits[finding.kind];
  else edits[finding.kind] = value;
  return { edits, removed: draft.removed.filter((kind) => kind !== finding.kind) };
}

/** Removes a finding. Its edit is kept, so Undo brings back what the person last saw. */
export function removeFinding(draft: FindingsDraft, kind: FindingKind): FindingsDraft {
  if (draft.removed.includes(kind)) return draft;
  return { ...draft, removed: [...draft.removed, kind] };
}

/** Undo on a removed finding: it comes back as it was. */
export function undoRemove(draft: FindingsDraft, kind: FindingKind): FindingsDraft {
  return { ...draft, removed: draft.removed.filter((item) => item !== kind) };
}

/** Undo on an edited finding: back to what the lookup found. */
export function revertEdit(draft: FindingsDraft, kind: FindingKind): FindingsDraft {
  if (!(kind in draft.edits)) return draft;
  const edits = { ...draft.edits };
  delete edits[kind];
  return { ...draft, edits };
}

/** The last removal, for ⌘Z: brings back the finding removed most recently. */
export function undoLastRemove(draft: FindingsDraft): FindingsDraft {
  const last = draft.removed[draft.removed.length - 1];
  return last ? undoRemove(draft, last) : draft;
}

export const isRemoved = (draft: FindingsDraft, kind: FindingKind) => draft.removed.includes(kind);
export const isEdited = (draft: FindingsDraft, kind: FindingKind) => kind in draft.edits;

/** A finding as the card shows it: the person's value over the found one. */
export function shownValue(draft: FindingsDraft, finding: Finding): FindingValue {
  return draft.edits[finding.kind] ?? finding.value;
}

/** The findings that will be applied: the ones not removed, with the person's values. */
export function keptFindings(findings: readonly Finding[], draft: FindingsDraft): Finding[] {
  return findings.filter((finding) => !isRemoved(draft, finding.kind)).map((finding) => ({ ...finding, value: shownValue(draft, finding) }));
}

/** "Confirm 5 findings". */
export function confirmLabel(findings: readonly Finding[], draft: FindingsDraft): string {
  const count = keptFindings(findings, draft).length;
  if (count === 0) return "Continue";
  return `Confirm ${count} ${count === 1 ? "finding" : "findings"}`;
}

function sameValue(a: FindingValue, b: FindingValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

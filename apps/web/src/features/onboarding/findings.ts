/**
 * What a company's website said about it, and what the person makes of it: changed, removed and
 * brought back before they continue. Nothing is applied until then. Their changes are a draft over
 * what was found.
 */
import type { Finding, FindingKind, FindingValue } from "./types";

type Values = Readonly<Partial<Record<FindingKind, FindingValue>>>;

export interface FindingsDraft {
  /** Values the person changed, or typed where nothing was found, by finding kind. */
  edits: Values;
  /** Findings the person removed, in the order they removed them. */
  removed: readonly FindingKind[];
  /** What they changed of another website's findings. It shows only where this one says nothing. */
  earlier?: Values;
}

export const emptyFindingsDraft: FindingsDraft = Object.freeze({ edits: {}, removed: [] });

/** Changes a finding's value. Editing a removed finding brings it back. */
export function editFinding(draft: FindingsDraft, finding: Finding, value: FindingValue): FindingsDraft {
  if (value.kind !== finding.kind) throw new Error(`A ${value.kind} value can't go on the ${finding.kind} finding.`);
  const edits = { ...draft.edits };
  if (sameValue(value, finding.value)) delete edits[finding.kind];
  else edits[finding.kind] = value;
  return { ...draft, edits, removed: draft.removed.filter((kind) => kind !== finding.kind) };
}

/** Changes a value wherever it comes from: over what was found, or typed where nothing was. */
export function setValue(draft: FindingsDraft, findings: readonly Finding[], value: FindingValue): FindingsDraft {
  const found = findings.find((finding) => finding.kind === value.kind);
  if (found) return editFinding(draft, found, value);
  return { ...draft, edits: { ...draft.edits, [value.kind]: value }, removed: draft.removed.filter((kind) => kind !== value.kind) };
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

/** The last removal, for ⌘Z: brings back the finding removed most recently. */
export function undoLastRemove(draft: FindingsDraft): FindingsDraft {
  const last = draft.removed[draft.removed.length - 1];
  return last ? undoRemove(draft, last) : draft;
}

export const isRemoved = (draft: FindingsDraft, kind: FindingKind) => draft.removed.includes(kind);

/** A finding as it shows: the person's value over the found one. */
export function shownValue(draft: FindingsDraft, finding: Finding): FindingValue {
  return draft.edits[finding.kind] ?? finding.value;
}

/** What will be applied: the findings not removed, with the person's values, and what they typed where nothing was found. A value of theirs has no source. */
export function keptFindings(findings: readonly Finding[], draft: FindingsDraft): Finding[] {
  const found = findings.map((finding): Finding => (draft.edits[finding.kind] ? { ...finding, value: shownValue(draft, finding), source: null } : finding));
  const typed = Object.values({ ...draft.earlier, ...draft.edits })
    .filter((value) => !findings.some((finding) => finding.kind === value.kind))
    .map((value): Finding => ({ kind: value.kind, value, source: null }));
  return [...found, ...typed].filter((finding) => !isRemoved(draft, finding.kind));
}

/** One of the kept values, or null when there is none. */
export function valueOf<K extends FindingKind>(kept: readonly Finding[], kind: K): Extract<FindingValue, { kind: K }> | null {
  const finding = kept.find((item) => item.kind === kind);
  return finding ? (finding.value as Extract<FindingValue, { kind: K }>) : null;
}

/**
 * Another website is read. What the person typed where the last one said nothing stays. What they
 * changed of its findings was about that company, so it shows only where the new one says nothing.
 */
export function forAnotherSite(draft: FindingsDraft, findings: readonly Finding[]): FindingsDraft {
  const found = new Set<string>(findings.map((finding) => finding.kind));
  const edits = Object.entries(draft.edits);
  return {
    edits: Object.fromEntries(edits.filter(([kind]) => !found.has(kind))),
    removed: [],
    earlier: { ...draft.earlier, ...Object.fromEntries(edits.filter(([kind]) => found.has(kind))) },
  };
}

function sameValue(a: FindingValue, b: FindingValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

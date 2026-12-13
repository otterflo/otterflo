import type { Check, Severity } from "@otterflo/cad";

/*
 * The Checks strip under the canvas: one line when closed ("0 errors · 2 warnings", then the first
 * issue), the whole list when open. Errors come first, then warnings, then notes (the engine's
 * "info"), each in the engine's order.
 */

const RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export type ChecksSummary = {
  errors: number;
  warnings: number;
  notes: number;
  /** "0 errors · 2 warnings", with "· 1 note" only when there are notes. */
  parts: { severity: Severity; text: string; count: number }[];
  text: string;
  /** Most severe first. */
  sorted: Check[];
  first: Check | null;
};

export function sortChecks(checks: readonly Check[]): Check[] {
  return checks
    .map((check, index) => ({ check, index }))
    .sort((a, b) => RANK[a.check.severity] - RANK[b.check.severity] || a.index - b.index)
    .map(({ check }) => check);
}

export function checksSummary(checks: readonly Check[]): ChecksSummary {
  const errors = checks.filter((check) => check.severity === "error").length;
  const warnings = checks.filter((check) => check.severity === "warning").length;
  const notes = checks.filter((check) => check.severity === "info").length;
  const parts: ChecksSummary["parts"] = [
    { severity: "error", count: errors, text: plural(errors, "error", "errors") },
    { severity: "warning", count: warnings, text: plural(warnings, "warning", "warnings") },
  ];
  if (notes > 0) parts.push({ severity: "info", count: notes, text: plural(notes, "note", "notes") });
  const sorted = sortChecks(checks);
  return { errors, warnings, notes, parts, text: parts.map((part) => part.text).join(" · "), sorted, first: sorted[0] ?? null };
}

/** True when Locate has somewhere to go. */
export function canLocate(check: Check): boolean {
  return Boolean(check.at && (check.at.part || check.at.point));
}

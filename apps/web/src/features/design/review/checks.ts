/*
 * A design request's review (W109, contracts/design.md "Design requests"): "Before you approve",
 * who the reviewer is, and who sees Approve and Request changes.
 */

/** `GET /v1/workspaces/:id/designs/:nodeId/checks`. */
export interface DesignChecks {
  brand: { kit?: { folder: string; found: boolean; problem: string | null }; warnings: number | unknown[]; byArtboard?: unknown };
  sizes: { ok: number; total: number; mismatches: { artboard: string; preset: string; expected: unknown; actual: unknown }[] };
  comments: { open: number; resolved: number };
}

export interface CheckRow {
  id: "brand" | "sizes" | "comments";
  label: string;
  detail: string;
  /** Green check when true; an indigo dot asks for a look. */
  ok: boolean;
}

const count = (value: number | unknown[] | null | undefined) => (Array.isArray(value) ? value.length : typeof value === "number" ? value : 0);

/** The three rows: On brand, Sizes match each network, Open comments. */
export function beforeYouApprove(checks: DesignChecks): CheckRow[] {
  const warnings = count(checks.brand?.warnings);
  // Without a kit the caller can read there are no brand checks: nothing to warn about.
  const noKit = checks.brand?.kit ? !checks.brand.kit.found : false;
  const sizes = checks.sizes ?? { ok: 0, total: 0, mismatches: [] };
  const open = checks.comments?.open ?? 0;
  return [
    noKit
      ? { id: "brand", label: "On brand", detail: "No brand kit", ok: true }
      : { id: "brand", label: "On brand", detail: `${warnings} ${warnings === 1 ? "warning" : "warnings"}`, ok: warnings === 0 },
    {
      id: "sizes",
      label: "Sizes match each network",
      detail: sizes.total === 0 ? "No presets" : `${sizes.ok} of ${sizes.total}`,
      ok: sizes.ok >= sizes.total,
    },
    { id: "comments", label: "Open comments", detail: String(open), ok: open === 0 },
  ];
}

export interface ReviewerRef {
  id: string;
  name: string | null;
}

/**
 * The task's reviewer, read whether the API sends `user:<id>` (as the front matter holds it) or a
 * person like the assignee (`{ type, id, name }`).
 */
export function reviewerOf(task: object): ReviewerRef | null {
  const value = (task as { reviewer?: unknown }).reviewer;
  if (typeof value === "string") {
    const match = /^user:(.+)$/.exec(value.trim());
    return match ? { id: match[1]!, name: null } : null;
  }
  if (value && typeof value === "object" && "id" in value && typeof (value as { id: unknown }).id === "string") {
    const { id, name } = value as { id: string; name?: unknown };
    return { id, name: typeof name === "string" ? name : null };
  }
  return null;
}

/**
 * The task's design: the workspace path of a folder inside a team folder, such as
 * `/Marketing/Spring launch/Social posts` (a design is a plain folder marked by its design.json,
 * contracts/design.md "Marked by design.json"; a legacy `.design` path reads the same), or null.
 */
export function designPathOf(task: object): string | null {
  const design = (task as { design?: unknown }).design;
  const segments = (typeof design === "string" ? design.trim() : "").split("/").filter(Boolean);
  if (segments.length < 2 || segments.some((segment) => segment === "." || segment === "..")) return null;
  return `/${segments.join("/")}`;
}

/**
 * Who sees Approve and Request changes: only the reviewer when there is one; otherwise anyone who
 * can edit the task. A task that's done or canceled has nothing left to review.
 */
export function canReview(input: { reviewerId: string | null; me: string; canEdit: boolean; status: string | null }): boolean {
  if (input.status === "done" || input.status === "canceled") return false;
  return input.reviewerId ? input.reviewerId === input.me : input.canEdit;
}

/** The task comment Request changes posts: what the reviewer wrote, or a plain default. */
export function changesComment(note: string): string {
  const text = note.trim();
  return text ? `Changes requested: ${text}` : "Changes requested.";
}

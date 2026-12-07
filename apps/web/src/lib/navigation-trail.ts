/*
 * Where this tab has been: the pages the router showed, newest last, for "back to where you came
 * from" (Design's back button, contracts/design.md, "Where a design opens"). Each tab keeps its
 * own (sessionStorage), so a reload keeps it and another tab doesn't share it. At most MAX_TRAIL
 * entries; the same address twice in a row counts once.
 */

export interface TrailEntry {
  /** Path, query and hash: what to navigate back to. */
  href: string;
  pathname: string;
}

export const MAX_TRAIL = 20;
const KEY = "otterflo.trail";

let memory: TrailEntry[] | null = null;

const isEntry = (value: unknown): value is TrailEntry =>
  Boolean(value) && typeof (value as TrailEntry).href === "string" && typeof (value as TrailEntry).pathname === "string";

function load(): TrailEntry[] {
  if (memory) return memory;
  try {
    const raw = globalThis.sessionStorage?.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    memory = Array.isArray(parsed) ? parsed.filter(isEntry).slice(-MAX_TRAIL) : [];
  } catch {
    memory = [];
  }
  return memory;
}

/** The trail with `entry` added at its end: the same list when it is already the newest. */
export function withEntry(trail: readonly TrailEntry[], entry: TrailEntry): readonly TrailEntry[] {
  if (trail[trail.length - 1]?.href === entry.href) return trail;
  return [...trail, { href: entry.href, pathname: entry.pathname }].slice(-MAX_TRAIL);
}

/** Notes a page the router showed. Never throws; without storage it lasts for this page. */
export function recordLocation(location: TrailEntry): void {
  const before = load();
  const after = withEntry(before, location);
  if (after === before) return;
  memory = [...after];
  try {
    globalThis.sessionStorage?.setItem(KEY, JSON.stringify(memory));
  } catch {
    // Private windows and full storage: the trail lives for this page only.
  }
}

/** The pages this tab showed, oldest first. */
export function readTrail(): readonly TrailEntry[] {
  return load();
}

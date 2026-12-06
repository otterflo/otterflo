// A person's visits to Files Home (contracts/product-api.md, "Files Home", "Visits"): when they
// last saw it, and when the visit before ended. "Since you were here" starts where the previous
// visit ended, and stays put for the whole visit, so a reload never empties it. Framework-free.

/** A gap this long or longer between two looks at Home starts a new visit. */
export const VISIT_GAP_MS = 30 * 60_000;

/** Until a person's first visit is over, Home covers this long. */
export const FIRST_VISIT_WINDOW_MS = 7 * 24 * 60 * 60_000;

/** A moment in a visit, with the activity log's newest `seq` then. */
export interface VisitMark {
  at: Date;
  seq: number;
}

export interface Visit {
  /** When the person last saw Home. */
  last: VisitMark;
  /** When their visit before the current one ended; null until one has. */
  previous: VisitMark | null;
}

const sameVisit = (visit: Visit, now: Date) => now.getTime() - visit.last.at.getTime() < VISIT_GAP_MS;

/**
 * Where "since you were here" starts at `now`: the end of the previous visit. While the current
 * visit goes on, that is the visit before it; once the gap is long enough, it is the last time
 * they saw Home. Null before the person's first visit is over.
 */
export function baselineOf(visit: Visit | null, now: Date): VisitMark | null {
  if (!visit) return null;
  return sameVisit(visit, now) ? visit.previous : visit.last;
}

/** The visit after the person saw Home at `now`, when the activity log's newest change was `seq`. */
export function afterSeen(visit: Visit | null, now: Date, seq: number): Visit {
  const mark: VisitMark = { at: now, seq };
  if (!visit) return { last: mark, previous: null };
  // A look from a clock behind the last one keeps the later mark.
  const last = now.getTime() >= visit.last.at.getTime() ? mark : visit.last;
  if (sameVisit(visit, now)) return { last, previous: visit.previous };
  return { last, previous: visit.last };
}

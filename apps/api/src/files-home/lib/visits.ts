// A person's visits to Files Home (contracts/product-api.md, "Files Home", "Visits"): when they
// last saw it, and when the visit before ended. "Since you were here" starts where the previous
// visit ended, and stays put for the whole visit, so a reload never empties it. History draws the
// same line ("History"). Framework-free: reading one takes the query function.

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

/** A person's row in `files_home_visits`, as Postgres answers it. */
export interface VisitRow {
  last_seen_at: Date;
  last_seen_seq: string;
  previous_seen_at: Date | null;
  previous_seen_seq: string | null;
}

export const toVisit = (row: VisitRow | undefined): Visit | null =>
  row
    ? {
        last: { at: new Date(row.last_seen_at), seq: Number(row.last_seen_seq) },
        previous: row.previous_seen_at ? { at: new Date(row.previous_seen_at), seq: Number(row.previous_seen_seq ?? 0) } : null,
      }
    : null;

/** A person's visits in a workspace; null before their first. `lock` keeps the row until the transaction around it ends. */
export async function readVisit(query: (sql: string, params: unknown[]) => Promise<unknown>, workspaceId: string, userId: string, options: { lock?: boolean } = {}): Promise<Visit | null> {
  const rows = (await query(
    `SELECT "last_seen_at", "last_seen_seq", "previous_seen_at", "previous_seen_seq" FROM "files_home_visits"
     WHERE "workspace_id" = $1 AND "user_id" = $2${options.lock ? ' FOR UPDATE' : ''}`,
    [workspaceId, userId],
  )) as VisitRow[];
  return toVisit(rows[0]);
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

// How long Otterflo keeps sign-in sessions, company lookups' personal details and plugin actions
// (the Privacy Policy's "How long we keep information"; contracts/product-api.md, "Data
// retention"; contracts/onboarding.md, "Company lookup"; contracts/plugins.md, "Actions").
// Framework-free.

const DAY_MS = 24 * 60 * 60_000;

export const RETENTION = {
  /** Session records are deleted within this many days after they end (expire). Signing out deletes one at once. */
  sessionDays: 90,
  /** A lookup's email address and client address are kept up to this many days. */
  lookupDays: 30,
  /** A plugin action (what an agent did with an app account, in a line) is kept this many days after its call. */
  pluginActionDays: 90,
  /** An agent's ask for a plugin, and a member's request to an admin, are kept this many days after they were last made. */
  pluginAskDays: 90,
} as const;

/**
 * The sweep runs once a day, so it takes what is a day short of the limit: whatever crosses the
 * limit is gone by then, even when the sweep runs just before it does.
 */
export const SWEEP_MARGIN_DAYS = 1;

/** How often each API instance checks whether today's sweep has run, and when it first does. */
export const CHECK_EVERY_MS = 60 * 60_000;
export const FIRST_CHECK_MS = 60_000;
/** One sweep a day across instances: the lock outlives the sweep, and lapses before the next day's. */
export const SWEEP_LOCK_KEY = 'otterflo:retention:daily';
export const SWEEP_LOCK_MS = 23 * 60 * 60_000;
/** Rows changed per statement, so no statement holds many locks or runs long. */
export const BATCH = 1000;

/** The moment before which something is old enough: `days` before `now`. */
export function cutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/** What a sweep did. */
export interface SweepResult {
  /** Session records deleted. */
  sessions: number;
  /** Lookups deleted: no workspace was made from them. */
  lookupsDeleted: number;
  /** Lookups a workspace was made from, whose email and client address were cleared. */
  lookupsCleared: number;
  /** Plugin actions deleted. */
  pluginActions: number;
  /** Agents' asks for plugins and members' requests to an admin deleted (contracts/plugins.md, "Agents asked for", "Asking an admin"). */
  pluginAsks: number;
}

/**
 * The rows a statement changed, whichever way the driver answers: `[rows, count]` for an UPDATE or
 * DELETE with RETURNING, or the rows.
 */
export function changedRows(result: unknown): number {
  if (Array.isArray(result) && result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number') return result[1];
  return Array.isArray(result) ? result.length : 0;
}

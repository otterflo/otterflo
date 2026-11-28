import { createHash } from 'node:crypto';

/**
 * Routine jitter (contracts/routines.md, "Schedule"): each routine's scheduled firings start a
 * fixed number of seconds after their slot, in [0, ROUTINE_JITTER_SECONDS), so routines set for
 * :00 don't all start at once. The delay comes from the routine's id, so it is the same on every
 * API instance and at every slot, and `jitterSql` gives the same number in Postgres.
 */

/** The first 7 hex digits of the MD5 of the lowercase id: 28 bits, never negative in Postgres' `int`. */
const HEX_DIGITS = 7;

/** A routine's delay after each of its slots, in whole seconds: 0 when the window is 0. */
export function jitterSeconds(routineId: string, windowSeconds: number): number {
  const window = Math.floor(windowSeconds);
  if (!(window > 0)) return 0;
  const digest = createHash('md5').update(routineId.toLowerCase()).digest('hex');
  return Number.parseInt(digest.slice(0, HEX_DIGITS), 16) % window;
}

/**
 * The same delay in SQL, in seconds, for a uuid column such as `"id"`. Postgres prints a uuid in
 * lowercase, as `jitterSeconds` hashes it.
 */
export function jitterSql(idColumn: string, windowSeconds: number): string {
  const window = Math.floor(windowSeconds);
  if (!(window > 0)) return '0';
  return `((('x' || substr(md5(${idColumn}::text), 1, ${HEX_DIGITS}))::bit(${HEX_DIGITS * 4})::int) % ${window})`;
}

/** When a slot's firing may start: the slot plus the routine's delay. */
export function startsAt(slot: Date, routineId: string, windowSeconds: number): Date {
  return new Date(slot.getTime() + jitterSeconds(routineId, windowSeconds) * 1000);
}

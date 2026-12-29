// One routine at a time (contracts/routines.md, "Limits and firings" and "Changes"): its firings and
// its changes take turns on an advisory lock. Framework-free, so other modules that change routines
// take it too.
import type { EntityManager } from 'typeorm';

/** Firings and changes of one routine take turns (two-key form, "ofaf"). */
export const ROUTINE_LOCK = 0x6f66_6166;

/**
 * Waits for the routine's turn, and holds it until the transaction ends. Taken before any lock on the
 * routine's row; a transaction that takes several takes them in the order of the routines' ids.
 */
export const lockRoutine = (manager: Pick<EntityManager, 'query'>, routineId: string): Promise<unknown> =>
  manager.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [ROUTINE_LOCK, routineId]);

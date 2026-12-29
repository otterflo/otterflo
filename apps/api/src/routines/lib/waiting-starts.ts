// A start that waits for its routine's chat (contracts/routines.md, "A start that waits for its
// chat"): one that finds someone else's run going there is skipped, and tried again until the chat is
// free or its hour is over. Framework-free.
import type { EntityManager } from 'typeorm';
import type { RoutineFiring } from '../entities/routine-firing.entity.js';
import type { Routine } from '../entities/routine.entity.js';

/** How long a start waits for its chat. */
export const CHAT_WAIT_MS = 60 * 60_000;

/** Why it hasn't started, on its firing. */
export const CHAT_BUSY = 'Its chat was busy';

/**
 * Until when a firing waits for its routine's chat. Null when it doesn't: it isn't one that waits, its
 * hour is over, or the routine was paused since. One asked for by hand on a routine that was paused
 * already waits on: Run now works on those.
 */
export function waitsUntil(
  firing: Pick<RoutineFiring, 'status' | 'triggerKind' | 'retryUntil' | 'createdAt'>,
  routine: Pick<Routine, 'state' | 'pausedAt'>,
  now: Date,
): Date | null {
  if (firing.status !== 'skipped' || !firing.retryUntil || firing.retryUntil <= now) return null;
  const pausedSince = routine.state === 'paused' && (firing.triggerKind !== 'manual' || !routine.pausedAt || routine.pausedAt > firing.createdAt);
  return pausedSince ? null : firing.retryUntil;
}

/**
 * Ends, for good, the waits its pause gave up: the ones `waitsUntil` says nothing of while it is paused.
 * Called before it is turned on again, as nothing tells afterwards that it was paused in between. The
 * caller holds the routine's lock.
 */
export const endGivenUp = (manager: Pick<EntityManager, 'query'>, routineId: string): Promise<unknown> =>
  manager.query(
    `UPDATE "routine_firings" f SET "retry_until" = NULL FROM "routines" r
     WHERE r."id" = $1 AND f."routine_id" = r."id" AND f."retry_until" IS NOT NULL AND r."state" = 'paused'
       AND (f."trigger_kind" <> 'manual' OR r."paused_at" IS NULL OR r."paused_at" > f."created_at")`,
    [routineId],
  );

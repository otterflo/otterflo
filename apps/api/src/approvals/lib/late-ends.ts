// How a card ended once its run was over (contracts/plugins.md, "Waiting actions"). A write waits for
// its person for a day and a question as long as it takes, so both are often answered after their
// run's last event, or a later run changes the write. A run takes no events then, so none of its own
// says so, and a page that reads them would show a card that waits for good. The event that asked for
// the card says it instead, as it is read. Framework-free.
import { isUuid } from '../../common/lib/ids.js';
import type { StoredRunEvent } from '../../runs/lib/run-events.js';

/** Runs a statement; a SELECT answers its rows. */
type Query = (sql: string, params: unknown[]) => Promise<Array<Record<string, any>>>;

function cardOf(event: StoredRunEvent): (Record<string, unknown> & { id: string }) | null {
  const card = event.type === 'approval.requested' ? (event.data.approval as Record<string, unknown> | null | undefined) : null;
  return card && isUuid(card.id) ? (card as Record<string, unknown> & { id: string }) : null;
}

/**
 * A run's events with each such card as it ended: its state, the decision, when, and the newer card
 * that took its place. Not what was said with the answer: a run's readers may not all see that.
 */
export async function withLateEnds(query: Query, runId: string, events: StoredRunEvent[]): Promise<StoredRunEvent[]> {
  const asked = events.flatMap((event) => cardOf(event)?.id ?? []);
  if (!asked.length) return events;
  // The end of a run closes the cards that hold it, without a time of their own: its last event says that.
  const rows = await query(
    `SELECT a."id", a."status", a."decision", a."decided_at", a."plugin"->>'replacedBy' AS "replaced_by"
     FROM "approvals" a JOIN "runs" r ON r."id" = a."run_id"
     WHERE a."run_id" = $1 AND a."id" = ANY($2::uuid[]) AND r."finished_at" IS NOT NULL AND a."status" <> 'pending' AND a."decided_at" IS NOT NULL
       AND a."id"::text NOT IN (SELECT e."data"->>'approvalId' FROM "run_events" e WHERE e."run_id" = $1 AND e."type" = 'approval.resolved'
         AND e."data"->>'approvalId' IS NOT NULL AND e."data"->>'status' IS DISTINCT FROM 'waiting')`,
    [runId, asked],
  );
  if (!rows.length) return events;
  const ends = new Map(rows.map((row) => [row.id as string, row]));
  return events.map((event) => {
    const card = cardOf(event);
    const end = card && ends.get(card.id);
    if (!end) return event;
    const approval = {
      ...card,
      status: end.status,
      decision: end.decision,
      decidedAt: end.decided_at,
      ...(end.replaced_by && card.plugin ? { plugin: { ...(card.plugin as Record<string, unknown>), replacedBy: end.replaced_by } } : {}),
    };
    return { ...event, data: { ...event.data, approval } };
  });
}

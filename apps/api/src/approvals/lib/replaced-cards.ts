// Changing a write that waits for its person's yes (contracts/plugins.md, "Changing a card that
// waits"). A card is never edited by its agent: it makes the call again with `replaces`, and the new
// call's card takes the old one's place. The new card is made and the old one closed in the same
// transaction, with the old one's row held, so one of the two can always be answered and never both.
// An answer that came first counts, and no new card is made. An agent may only do this to its own
// person's card, asked for in the same chat or task, or over the same connection. Framework-free.
import type { Approval } from '../entities/approval.entity.js';
import { type CardCall, outcomeOf } from './card-outcomes.js';
import { replacedByOf } from './write-cards.js';

/** Runs a statement; a SELECT answers its rows. */
type Query = (sql: string, params: unknown[]) => Promise<Array<Record<string, any>>>;

/** Where the call that wants the place comes from: a run, or an agent on a person's own computer. */
export type CardPlace = { workspaceId: string; userId: string } & (
  | { run: { id: string; chatId: string | null; taskId: string | null } }
  | { session: { connectionId: string | null; apiKeyId: string | null } }
);

export interface NamedCard extends Pick<Approval, 'id' | 'runId' | 'tool' | 'status' | 'message' | 'plugin' | 'createdAt' | 'decidedAt' | 'expiresAt'> {
  /** It can still be answered, so another may take its place. */
  waits: boolean;
  /** Its run still goes, so what happens to it is in the run's events. */
  runGoes: boolean;
  call: CardCall | null;
}

/**
 * The card a call names in `replaces`, when it is one of its own to change; null for any other, as for
 * an id that is nobody's. `hold` keeps its answer from changing until the transaction ends.
 */
export async function cardToReplace(query: Query, id: string, place: CardPlace, options: { hold?: boolean } = {}): Promise<NamedCard | null> {
  const run = 'run' in place ? place.run : null;
  const session = 'session' in place ? place.session : null;
  const [row] = await query(
    `SELECT a."id", a."run_id", a."tool", a."status", a."message", a."plugin", a."created_at", a."decided_at", a."expires_at",
       a."status" = 'pending' AND (a."expires_at" IS NULL OR a."expires_at" > now()) AS "waits",
       r."id" IS NOT NULL AND r."finished_at" IS NULL AS "run_goes",
       c."outcome", c."error_code", c."finished_at"
     FROM "approvals" a
     LEFT JOIN "runs" r ON r."id" = a."run_id"
     LEFT JOIN LATERAL (SELECT * FROM "plugin_calls" WHERE "approval_id" = a."id" ORDER BY "created_at" DESC LIMIT 1) c ON true
     WHERE a."id" = $1 AND a."workspace_id" = $2 AND a."requested_for" = $3 AND a."plugin" IS NOT NULL
       AND CASE WHEN $4::uuid IS NULL
         THEN a."run_id" IS NULL AND a."connection_id" IS NOT DISTINCT FROM $7::uuid AND a."api_key_id" IS NOT DISTINCT FROM $8::uuid
         ELSE a."run_id" = $4 OR r."chat_id" = $5::uuid OR (r."kind" = 'task' AND upper(r."task_id") = upper($6::text))
       END${options.hold ? '\n     FOR UPDATE OF a' : ''}`,
    [id, place.workspaceId, place.userId, run?.id ?? null, run?.chatId ?? null, run?.taskId ?? null, session?.connectionId ?? null, session?.apiKeyId ?? null],
  );
  if (!row) return null;
  return {
    id: row.id,
    runId: row.run_id,
    tool: row.tool,
    status: row.status,
    message: row.message,
    plugin: row.plugin,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    expiresAt: row.expires_at,
    waits: row.waits === true,
    runGoes: row.run_goes === true,
    call: row.outcome ? { outcome: row.outcome, errorCode: row.error_code, finishedAt: row.finished_at } : null,
  };
}

/** Closes a card for the one that takes its place, its call with it: in the transaction that makes the new one and holds this one. */
export async function closeReplaced(query: Query, id: string, by: string): Promise<void> {
  await query(`UPDATE "approvals" SET "status" = 'canceled', "decided_at" = now(), "plugin" = "plugin" || jsonb_build_object('replacedBy', $2::text) WHERE "id" = $1 AND "status" = 'pending'`, [id, by]);
  await query(`UPDATE "plugin_calls" SET "outcome" = 'canceled', "error_code" = 'replaced', "finished_at" = now() WHERE "approval_id" = $1 AND "outcome" = 'waiting'`, [id]);
}

/** What an agent hears of a card it can't change, whether it is someone else's, from somewhere else or nobody's. */
export const notHereToChange = (id: string): string =>
  `There is no card ${id} here to change. Only a write of yours that still waits for the person you work for, asked for in this same chat or task, can be. ` +
  'If it is from somewhere else, ask them to change it there.';

function since(at: Date, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at.getTime()) / 60_000);
  if (!minutes) return 'less than a minute ago';
  const hours = Math.floor(minutes / 60);
  const [count, unit] = !hours ? [minutes, 'minute'] : hours < 48 ? [hours, 'hour'] : [Math.floor(hours / 24), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}

/** What an agent hears that wanted to change a card that no longer waits: how it ended, and what is left to do. */
export function noLongerWaits(card: NamedCard, now = Date.now()): string {
  const yes = 'The person you work for said yes to that card before you changed it';
  const anew = 'To ask for this one, call this again without replaces.';
  const told = "Nothing new was asked: tell them so, and don't send another unless they ask.";
  const outcome = outcomeOf(card, card.call, now);
  switch (outcome?.state) {
    case 'denied': {
      const said = card.message?.trim();
      return (
        `The person you work for said no to that card${said ? `: ${said}${/[.!?]$/.test(said) ? '' : '.'}` : '.'} ` +
        'If they asked for this change, call this again without replaces; otherwise carry on without it.'
      );
    }
    case 'expired':
      return `Nobody answered that card in time, so it never went out. ${anew}`;
    case 'canceled': {
      const by = replacedByOf(card.plugin);
      if (by) return `Another card took that one's place already. To change it, call this again with replaces set to ${by}.`;
      return card.status === 'canceled' ? `That card was closed before it was answered, so it never went out. ${anew}` : `${yes}. ${outcome.reason} ${anew}`;
    }
    case 'failed':
      // Asked for anew, one that had gone out would go out twice.
      return outcome.unsure ? `${yes}, and nobody can tell whether it went out. ${told}` : `${yes}. ${outcome.reason} ${anew}`;
    case 'partly':
      return `${yes}. ${outcome.reason} Nothing new was asked: tell them so, and ask before you send the rest.`;
    default: {
      // Sent, or on its way. A call of long ago isn't kept, so nobody can say.
      const went = !outcome ? "what became of it isn't on record any more" : outcome.state === 'sent' ? `it went out ${since(outcome.at, now)}` : 'it is on its way';
      return `${yes}, and ${went}. ${told}`;
    }
  }
}

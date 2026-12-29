// History's cursor (contracts/product-api.md, "History", "Pages"): how far each of the lists its
// items come from was read, so the next page goes on there. It says where to look and never what
// may be seen: that is worked out anew for every page. Sealed, because a list can have stopped at
// something its reader may not know of. Framework-free.
import type { Sealer } from '../../encryption/lib/keyring.js';
import type { HistoryWho } from './told.js';

/** The last thing read of a list ordered by time, newest first. The time is Postgres' own, to the microsecond: a Date would lose some. */
export interface TimeMark {
  at: string;
  id: string;
}

/** SQL for a time as a mark has it. */
export const exactly = (time: string) => `to_char(${time} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Where each list goes on, after what was read of it. Null: it has nothing more, or isn't asked for. */
export interface HistoryMarks {
  /** Changes to files: the lines of the log below this `seq`. */
  files: number | null;
  /** Turns that worked in a repo, in conversations the reader can read, by when they ended. */
  turns: TimeMark | null;
  /** Everyone else's, by when GitHub had them. */
  pushed: TimeMark | null;
  /** Pushes nobody reported a turn for, by when GitHub had them. */
  unreported: TimeMark | null;
  /** Changes to routines. */
  routines: TimeMark | null;
}

export interface HistoryCursor extends HistoryMarks {
  /** The newest line of the log when the first page was read. Every page joins the lines up to it, so all of them agree on what one change is. */
  head: number;
}

/** After every id there is: a mark with it stands before all that happened at its time. */
const LAST_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

/** Where a list ordered by time starts for someone who asks at this moment, its whole millisecond included. */
export const markAt = (time: Date): TimeMark => ({ at: time.toISOString().replace('Z', '999Z'), id: LAST_ID });

/** Changes when what is in a cursor does: an older one is then no cursor any more. */
const VERSION = 1;
const MAX_LENGTH = 2000;

/** What a cursor belongs to: who asked, in which workspace, and for what. It goes on with that and nothing else. */
export interface CursorQuestion {
  workspaceId: string;
  userId: string;
  who: HistoryWho;
  teamId: string | null;
  folderIds: readonly string[];
}

const boundTo = (question: CursorQuestion) =>
  JSON.stringify([question.workspaceId, question.userId, question.who, question.teamId, [...question.folderIds].sort()]);

export function encodeCursor(cursor: HistoryCursor, sealer: Pick<Sealer, 'seal'>, question: CursorQuestion): string {
  return sealer.seal(JSON.stringify([VERSION, cursor]), boundTo(question));
}

/** The cursor, or null when this API didn't make it for this question. */
export function decodeCursor(value: string, sealer: Pick<Sealer, 'openText'>, question: CursorQuestion): HistoryCursor | null {
  if (value.length > MAX_LENGTH) return null;
  try {
    const [version, cursor] = JSON.parse(sealer.openText(value, boundTo(question))) as [number, HistoryCursor];
    return version === VERSION ? cursor : null;
  } catch {
    return null;
  }
}

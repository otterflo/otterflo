import type { InboxRow } from "@/features/inbox/rows";
import type { RoutineNotice } from "./types";

/*
 * The Inbox's `routine_paused` notices (contracts/routines.md, "Pausing") as rows: open ones need
 * the person, done ones are handled. Plain functions; ./inbox-rows.tsx draws them.
 */

export interface RoutineNoticeRow extends InboxRow {
  notice: RoutineNotice;
}

/** Open notices need the person; done ones are handled, at the time they were marked done. */
export function noticeRows(notices: readonly RoutineNotice[]): { needsYou: RoutineNoticeRow[]; handled: RoutineNoticeRow[] } {
  const needsYou: RoutineNoticeRow[] = [];
  const handled: RoutineNoticeRow[] = [];
  for (const notice of notices) {
    const key = `routine:${notice.id}`;
    if (notice.doneAt) handled.push({ key, at: notice.doneAt, notice });
    else needsYou.push({ key, at: notice.createdAt, notice });
  }
  return { needsYou, handled };
}

/** The notice's title: "Morning brief paused after 3 failed runs". */
export function noticeTitle(notice: Pick<RoutineNotice, "reason" | "routine">): string {
  const name = notice.routine.name;
  switch (notice.reason) {
    case "failures":
      return `${name} paused after 3 failed runs`;
    case "owner_left":
      return `${name} paused: its owner left`;
    case "lost_access":
      return `${name} paused: it lost access`;
    case "taken_over":
      return `${name} was taken over`;
    case "plugin_disconnected":
      return `${name} paused: a plugin it uses was disconnected`;
    case "combined":
      return `${name} was combined into a routine with lanes`;
    case "manual":
      return `${name} was paused`;
  }
}


import type { Chat } from "@/lib/api/types";
import { dayGroups } from "@/lib/time";

/*
 * Chats' side panel, on the frame every activity has: Pinned (the person's pins, in their order), then
 * their own chats by day, Shared with you (chats others shared with them), Archived, and Team Folders.
 * Everything but the pins goes by time, a lead that stays (features/swarms/standing-lead) too: its row
 * says how it stands. Plain, for the tests.
 */

/** How many chats of a list show before Show more, and how many more each adds. */
export const RECENT_CHATS = 10;
export const MORE_RECENT_CHATS = 10;

const newestFirst = (a: Pick<Chat, "updatedAt">, b: Pick<Chat, "updatedAt">) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);

export interface ChatsPanelGroups<T> {
  pinned: T[];
  recent: T[];
  shared: T[];
}

/** The person's chats by section: every pin first (whoever's chat), then their own and the shared ones. Archived ones aren't here. */
export function chatsPanelGroups<T extends Pick<Chat, "pinned" | "access" | "updatedAt" | "archived">>(chats: readonly T[]): ChatsPanelGroups<T> {
  const listed = chats.filter((chat) => !chat.archived);
  const pinned = listed.filter((chat) => chat.pinned);
  const rest = listed.filter((chat) => !chat.pinned);
  const shared = rest.filter((chat) => chat.access && chat.access !== "owner");
  const own = rest.filter((chat) => !chat.access || chat.access === "owner");
  return { pinned, recent: own.sort(newestFirst), shared: shared.sort(newestFirst) };
}

/** A list's rows: the first `RECENT_CHATS` plus `extra`, and whether there are more. */
export function pagedChats<T>(chats: readonly T[], extra: number): { shown: T[]; more: boolean } {
  const count = RECENT_CHATS + Math.max(0, extra);
  return { shown: chats.slice(0, count), more: chats.length > count };
}

/**
 * The chats under the names of their days: "Today", "Friday", then "Earlier" for what is a week old and
 * older. `now` is when a day's times are told from: under a day's name that day, so that they are clock
 * times, and under "Earlier" today, so that they are dates.
 */
export function chatDays<T extends Pick<Chat, "updatedAt">>(chats: readonly T[], now: Date): { title: string; now: Date; chats: T[] }[] {
  return dayGroups(chats, (chat) => chat.updatedAt, now).map(({ title, items }) => ({
    title,
    now: title === "Earlier" ? now : new Date(items[0]!.updatedAt),
    chats: items,
  }));
}

/** The chats of one team folder, newest first: pinned and shared ones too, archived ones not. */
export function chatsOfTeam<T extends Pick<Chat, "updatedAt" | "archived">>(chats: readonly T[], teamId: string, teamOf: (chat: T) => string | null): T[] {
  return chats.filter((chat) => !chat.archived && teamOf(chat) === teamId).sort(newestFirst);
}

/** Archived, newest first. */
export const archivedChats = <T extends Pick<Chat, "updatedAt">>(chats: readonly T[]): T[] => [...chats].sort(newestFirst);

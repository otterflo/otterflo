import type { Chat } from "@/lib/api/types";

/*
 * Chats' side panel (2026-12-08, on the frame every activity has): Pinned (the person's pins, in
 * their order), Recent (their own chats, newest first), Shared with you (chats others shared with
 * them) and Archived. Chats carry no teamspace or folder, so there is no Teamspaces section. A lead
 * that stays (features/swarms/standing-lead) comes first in Recent and in Shared with you. Plain,
 * for the tests.
 */

/** How many recent chats show before Show more, and how many more each adds. */
export const RECENT_CHATS = 10;
export const MORE_RECENT_CHATS = 10;

const isLead = (chat: object) => {
  const lead = (chat as { lead?: unknown }).lead;
  return Boolean(lead && typeof lead === "object");
};
const newestFirst = (a: Pick<Chat, "updatedAt">, b: Pick<Chat, "updatedAt">) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
const leadsThenNewest = <T extends Pick<Chat, "updatedAt">>(chats: readonly T[]): T[] => {
  const sorted = [...chats].sort(newestFirst);
  return [...sorted.filter(isLead), ...sorted.filter((chat) => !isLead(chat))];
};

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
  return { pinned, recent: leadsThenNewest(own), shared: leadsThenNewest(shared) };
}

/** Recent's rows: the first `RECENT_CHATS` plus `extra`, and whether there are more. */
export function pagedChats<T>(chats: readonly T[], extra: number): { shown: T[]; more: boolean } {
  const count = RECENT_CHATS + Math.max(0, extra);
  return { shown: chats.slice(0, count), more: chats.length > count };
}

/** Archived, newest first. */
export const archivedChats = <T extends Pick<Chat, "updatedAt">>(chats: readonly T[]): T[] => [...chats].sort(newestFirst);

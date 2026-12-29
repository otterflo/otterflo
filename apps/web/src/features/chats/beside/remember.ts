import type { AnyRouter } from "@tanstack/react-router";
import { queryKeys } from "@/lib/api/queries";
import type { Chat } from "@/lib/api/types";
import { chatsListQuery } from "../api";
import { isYoursAlone } from "../recent-chats";
import { here, personHere } from "./app";
import { column } from "./column";
import { newChat } from "./new-chat";
import { NEW_CHAT, addressOf, type Place } from "./place";
import { placeShown, type Move } from "./route";

/*
 * What this browser remembers of a move, once its page is there: which chat the person opened, which
 * one Home showed, and whether they closed the column. The address decides what is on screen;
 * this never changes it.
 */

/** The place before this one, its path and its entry in the browser's history. */
let last: { place: Place; path: string; entry: string } | null = null;
/** Whether the column was closed at an entry of the browser's history as the person left it. Back and Forward bring that back too. */
const closedAt = new Map<string, boolean>();

/** Nobody opened the chat at this address (./arrive.ts). */
export const cameByItself = (router: AnyRouter): boolean => (router.latestLocation.state as { cameByItself?: boolean }).cameByItself === true;

/** The entry on screen, in the browser's history. */
const entryOf = (state: unknown): string => (state as { __TSR_key?: string } | undefined)?.__TSR_key ?? "";

/** Before the person opens or closes the chat: how the column is now, for Back. */
export function rememberColumn(): void {
  const now = here();
  if (now) closedAt.set(entryOf(now.router.latestLocation.state), now.recent.getSnapshot().closed);
}

/** Whether a chat is theirs alone, when the app has it already; undefined while it doesn't know. */
export function knownAsOwn(chatId: string): boolean | undefined {
  const now = here();
  if (!now) return undefined;
  const chat =
    now.queryClient.getQueryData<Chat>(queryKeys.chat(chatId)) ??
    now.queryClient.getQueryData<Chat[]>(chatsListQuery(now.workspaceId).queryKey)?.find((each) => each.id === chatId);
  return chat ? isYoursAlone(chat, now.userId) : undefined;
}

/** The page was loaded again rather than opened: the chat on it wasn't opened now. */
function reloaded(): boolean {
  const load = globalThis.performance?.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  return load?.type === "reload" || load?.type === "back_forward";
}

/** Going through the recent chats with ⌃Tab: the ones passed by don't count as opened (./moves.ts). */
let passing = false;
export const passBy = (on: boolean): void => {
  passing = on;
};

/** What somebody asks for: this chat, or the one they had last, whichever that is. */
export type Asked = "this" | "last";

/** How the chat on screen came there. */
interface Came {
  chat: string;
  /** Null: with a page, by an address or by itself. */
  asked: Asked | null;
  /** They opened it: it is their last one once it is here. */
  opened: boolean;
  /** The chat that was beside the page until then. */
  instead: string | null;
  /** It has loaded, so they can open it. */
  here: boolean;
}
let came: Came | null = null;

/** What they asked for just now, until its move is over. */
let asking: { chat: string; how: Asked } | null = null;
export const askFor = (chat: string, how: Asked): void => {
  asking = { chat, how };
};

/** The place they leave for this one; null from another workspace, whose chats stay there. */
const leavingFor = (place: Place | null) => (last && last.place.workspace === place?.workspace ? last : null);

/** The chat beside the page they leave. One that never loaded is nothing to come back to: the one before it. */
function chatLeft(place: Place | undefined): string | null {
  if (!place?.page || !place.chat) return null;
  return came?.chat === place.chat && !came.here ? came.instead : place.chat;
}

/** How a chat came, also while its move is still on its way. */
export function howItCame(chatId: string): Pick<Came, "asked" | "instead"> {
  if (came?.chat === chatId) return came;
  return { asked: asking?.chat === chatId ? asking.how : null, instead: chatLeft(leavingFor(placeShown())?.place) };
}

/**
 * The chat on screen has loaded (./use-chat-found.ts), so it counts: as the one this tab showed last,
 * and as used where they opened it. One they can't open never does, and what they had stays as it was.
 */
export function chatIsHere(chatId: string): void {
  const recent = here()?.recent;
  if (!recent || came?.chat !== chatId || came.here) return;
  came.here = true;
  recent.showed(chatId);
  if (came.opened) recent.use(chatId, knownAsOwn(chatId));
}

/** Who made the last move. */
let person: string | null = null;

/** Every move of the app, once its page is on screen (./arrive.ts). */
export function remember(how: Move): void {
  const who = personHere();
  // They signed out here: whoever comes next, on this same page, has nothing of what they had open.
  if (person !== null && who !== person) startOver();
  person = who;
  const now = here();
  const place = placeShown();
  if (!now || !place) return;
  const { router, recent } = now;
  const { path } = addressOf(router.state.matches);
  const { chat } = place;
  const entry = entryOf(router.latestLocation.state);
  const leaving = leavingFor(place);
  // What a page put in the chat's place goes with the page.
  const { guest } = column.get();
  if (last && last.path !== path && guest && !guest.stays) column.giveBack();
  last = { place, path, entry };

  if (chat !== NEW_CHAT) newChat.leave();
  if (place.section === "files") recent.setHome(place.page || chat === NEW_CHAT ? null : chat);

  if (how === "back") {
    // As they leave it by Back, for Forward to come back to.
    if (leaving) closedAt.set(leaving.entry, recent.getSnapshot().closed);
    const closed = closedAt.get(entry);
    if (closed !== undefined) recent.setClosed(closed);
    else if (chat && place.page) recent.setClosed(false);
  }
  const asked = chat && asking?.chat === chat ? asking.how : null;
  asking = null;
  if (chat === NEW_CHAT) recent.showed(null);
  if (!chat || chat === NEW_CHAT) {
    came = null;
    return;
  }
  if (chat === leaving?.place.chat) return;
  const known = recent.getSnapshot().chats.some((each) => each.id === chat);
  const opened = !passing && !cameByItself(router) && (how === "go" || (how === "load" && !(known && reloaded())));
  came = { chat, asked, opened, instead: chatLeft(leaving?.place), here: false };
  // The app has it already, or its line in the list.
  if (knownAsOwn(chat) !== undefined) chatIsHere(chat);
}

/** What is kept in memory only: how the column was on each page, the new chat, what stood in the chat's place. */
function startOver(): void {
  last = null;
  came = null;
  asking = null;
  closedAt.clear();
  newChat.leave();
  column.giveBack();
}

/** For tests. */
export function resetRemembered(): void {
  startOver();
  person = null;
  passing = false;
}

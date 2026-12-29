import { isDesktop } from "@/features/desktop/bridge";
import { filesStore } from "@/features/files/files-store";
import { tabTarget } from "@/features/files/tab-address";
import type { Chat } from "@/lib/api/types";
import { at, pathIn, type ChatRef } from "@/lib/links";
import { chatsListQuery } from "../api";
import { startNewChatWith } from "../new-chat-text";
import { chatAfter, recentChatsStore } from "../recent-chats";
import { here, lastChat, type Here } from "./app";
import { column } from "./column";
import { newChat } from "./new-chat";
import { roomBeside } from "./panes";
import { NEW_CHAT } from "./place";
import { askFor, cameByItself, howItCame, knownAsOwn, passBy, rememberColumn } from "./remember";
import { addressAt, opensWithChat } from "./route";

/*
 * What a person does with the chat beside the page: opens one, closes it, gives it the whole width,
 * goes through the recent ones. Each is a move of the address, so Back undoes it; the page itself
 * stays as it is. Plain functions: components get them from ./use-chat-beside.ts.
 */

export interface ShowOptions {
  /** In place of the entry in the browser's history, so Back doesn't stop here. */
  replace?: boolean;
  /** Puts the cursor in the message box, also when this chat is there already. A new chat does so unless told otherwise. */
  focus?: boolean;
  /** Words a new chat starts with, for the person to finish. What they typed there stays, before them. */
  text?: string;
  /** They asked for the one they had last, whichever that is: a new one will do when it is gone. */
  last?: boolean;
}

/** Goes to an address without scrolling anything. On the page that is there already, its place in the text stays too. */
function put(now: Here, target: object, replace: boolean, state?: { cameByItself: boolean }): void {
  const here = (target as { to?: string }).to === ".";
  void now.router.navigate({ ...target, ...(here ? { hash: true, hashScrollIntoView: false } : {}), resetScroll: false, replace, ...(state ? { state } : {}) } as never);
}

/** A chat's own page. Its title reads well in the address; without it the address is put right later (../activity.tsx). */
function chatPage(now: Here, chat: string) {
  if (chat === NEW_CHAT) return at.chats();
  const listed = now.queryClient.getQueryData<Chat[]>(chatsListQuery(now.workspaceId).queryKey)?.find((each) => each.id === chat);
  return at.chat({ id: chat, title: listed?.title });
}

/** Puts a chat (null: none) in the address of the page, or on its own page in Chats. */
function putChat(now: Here, chat: string | null, replace: boolean, byItself?: boolean): void {
  const state = byItself === undefined ? undefined : { cameByItself: byItself };
  // Chats has it in the path.
  if (now.place.section === "chats") put(now, chatPage(now, chat ?? NEW_CHAT), replace, state);
  // `?ask=1` asked for Home's own page: a chat takes its place.
  else put(now, { to: ".", search: ({ ask: _ask, ...previous }: Record<string, unknown>) => ({ ...previous, chat: chat ?? undefined }) }, replace, state);
}

/** Shows a chat: beside the page, or as the page on Chats. The person's own act, so the column isn't closed any more. */
export function showChat(chat: string, { replace = false, focus = chat === NEW_CHAT, text, last = false }: ShowOptions = {}): void {
  const now = here();
  if (!now) return;
  askFor(chat, last ? "last" : "this");
  column.giveBack();
  if (chat !== now.place.chat && !replace) rememberColumn();
  now.recent.setClosed(false);
  if (chat === NEW_CHAT) {
    newChat.open();
    if (text) startNewChatWith(text);
  }
  if (focus) focusMessageBox();
  if (chat !== now.place.chat) putChat(now, chat, replace);
}

/** × on the chat: the page takes the width, and no chat comes by itself until the person opens one. */
export function closeChat(): void {
  const now = here();
  if (!now?.place.chat) return;
  const { place, recent, router } = now;
  if (!place.page) {
    // The chat was the page. In Home its own page is behind it; in Chats there is nothing to close it into.
    if (place.section === "files") put(now, { ...at.home(), search: { chat: undefined } }, false);
    return;
  }
  rememberColumn();
  // First: the other way round the next page would open it again.
  recent.setClosed(true);
  if (place.section !== "chats") return putChat(now, null, false);
  // What was beside the chat has a page of its own, in Home.
  openInHome(now, String((router.latestLocation.search as { file?: string }).file));
}

/** What a chat on Chats has beside it, on its own page in Home, without the chat. */
function openInHome(now: Here, tab: string): void {
  filesStore(now.workspaceId).openFile(tab);
  put(now, { ...tabTarget(tab, { file: () => undefined, source: () => undefined }), search: { chat: undefined } }, false);
}

/** The page the chat got the whole width from: ⌥⌘B goes back to it. */
let leftPage: { userId: string; workspaceId: string; href: string; tab: string | null; homePage: boolean } | null = null;

/** That page, for the person and the workspace it was left in. */
const pageLeft = (now: Here | null) => (leftPage && leftPage.userId === now?.userId && leftPage.workspaceId === now.workspaceId ? leftPage : null);

function leavePage({ router, userId, workspaceId, place }: Here): void {
  leftPage = { userId, workspaceId, href: router.latestLocation.href, tab: filesStore(workspaceId).getSnapshot().tabs.active, homePage: place.homePage === true };
}

/** × on the page: the chat has the whole width. */
export function closePage(): void {
  const now = here();
  if (!now?.place.chat || !now.place.page) return;
  const { place, router, workspaceId } = now;
  leavePage(now);
  if (place.section === "files") {
    // The file's own entry stays for Back. Its tab goes out of view as Home hears of the new
    // address (../../files/workbench.tsx); what shows at Home's own address already goes here.
    if (addressAt(router.latestLocation)?.path === "/") filesStore(workspaceId).goHome();
    put(now, { ...at.home(), search: { chat: place.chat } }, false);
  } else if (place.section === "chats") put(now, { to: ".", search: (previous: object) => ({ ...previous, file: undefined }) }, false);
  else put(now, chatPage(now, place.chat!), false);
}

/** Whether the chat alone can stand beside a page again: the one it got the whole width from, in this workspace. */
export const canGoBackToPage = (): boolean => pageLeft(here())?.homePage === false;

/** That page again, with the chat beside it or without. */
function backToPage(withChat: boolean): void {
  const now = here();
  const left = pageLeft(now);
  if (!now?.place.chat || !left) return;
  const { href, tab, homePage } = left;
  const { place, router, workspaceId, recent } = now;
  if (!withChat) {
    rememberColumn();
    recent.setClosed(true);
  }
  const back = new URL(href, "http://page.invalid");
  const file = back.searchParams.get("file");
  // Beside a chat on Chats, without the chat: what was there has a page of its own, in Home.
  if (file && !withChat) return openInHome(now, file);
  if (file) return put(now, { to: ".", search: (previous: object) => ({ ...previous, file }) }, false);
  // A tab without an address of its own shows at Home's.
  if (tab) filesStore(workspaceId).openFile(tab);
  // Nothing stands beside a chat on Home's own page.
  if (withChat && !homePage) back.searchParams.set("chat", place.chat!);
  else back.searchParams.delete("chat");
  void router.navigate({ href: back.pathname + back.search + back.hash, resetScroll: false } as never);
}

/** ⌥⌘B: the chat alone, and back to the page, with the chat beside it. Without a chat on screen, the last one. */
export function togglePage(): void {
  const now = here();
  if (!now) return;
  const { place } = now;
  if (place.chat && place.page) return closePage();
  if (place.chat) return backToPage(true);
  leavePage(now);
  const chat = lastChat(now);
  askFor(chat, "last");
  put(now, chatPage(now, chat), false);
}

/** A layout of the workspace's menu: the chat beside the page, or one of them alone. */
export function showLayout(layout: "both" | "page" | "chat"): void {
  const now = here();
  if (!now) return;
  const { place } = now;
  const chat = place.chat !== null;
  if (layout === "both") {
    if (!place.page) {
      if (place.chat === NEW_CHAT) newChat.open();
      backToPage(true);
    }
    // A new one may be in the address without being drawn: an empty page keeps it away (./use-chat-beside.ts).
    else if (!chat || place.chat === NEW_CHAT) showChat(place.chat ?? lastChat(now), { focus: true, last: true });
  } else if (layout === "page") {
    if (chat && place.page) closeChat();
    else if (chat) backToPage(false);
  } else if (!chat || place.page) togglePage();
}

/** For a question about something on the page: the chat on screen, or a new one, with the cursor in its box. */
export function bringChat(): void {
  const now = here();
  if (now) showChat(now.place.chat ?? NEW_CHAT, { focus: true });
}

/**
 * ⌘J. No chat on screen: the last one of this tab, else a new one, with the cursor in the box. One on
 * screen: the cursor goes in the box. In it already, or without a box: the chat closes, where a page is beside it.
 */
export function chatKey({ onScreen, inBox }: { onScreen: boolean; inBox: boolean }): void {
  const now = here();
  if (!now) return;
  if (column.get().guest) {
    column.giveBack();
    if (now.place.chat) return focusMessageBox();
  }
  if (!onScreen) showChat(now.place.chat ?? lastChat(now), { focus: true, last: true });
  else if (!inBox) focusMessageBox();
  else if (now.place.page) closeChat();
}

/** How many of the recent chats the title's menu lists, and ⌃Tab goes through. */
export const RECENT_SHOWN = 8;

let passing: { ids: readonly string[]; at: string } | null = null;

/** ⌃Tab and ⌃⇧Tab with the cursor in the chat: the next one of the recent chats, in the order they had when ⌃ went down. */
export function passThroughChats(step: 1 | -1, listed: (chatId: string) => boolean = () => true): void {
  const now = here();
  if (!now?.place.chat) return;
  const first = passing === null;
  const current = now.place.chat;
  passing ??= { ids: now.recent.getSnapshot().chats.map((chat) => chat.id).filter(listed).slice(0, RECENT_SHOWN), at: current };
  const next = chatAfter(passing.ids, passing.at, step);
  if (!next || next === passing.at) return;
  passing.at = next;
  passBy(true);
  showChat(next, { replace: !first, focus: true });
}

/** ⌃ is up again: the chat they stopped at is the one they opened. */
export function stopPassing(): void {
  if (!passing) return;
  const { at: chat } = passing;
  passing = null;
  passBy(false);
  if (chat !== NEW_CHAT) here()?.recent.use(chat);
}

/**
 * ⌘-click or a middle click on a chat: it opens and you stay where you are. In a browser it gets a tab
 * of the browser's; the Otterflo app has none, so it joins the recent ones.
 */
export function openBehind(chat: ChatRef, workspaceSlug: string): void {
  if (isDesktop()) here()?.recent.add(chat.id, knownAsOwn(chat.id));
  else globalThis.open?.(pathIn(workspaceSlug, at.chat(chat)), "_blank", "noopener");
}

/** The first message made this chat: it takes the new one's place, and the entry in the browser's history. */
export function chatMade(chatId: string, workspaceId: string): void {
  const now = here();
  // They may have moved on while it was on its way, to another chat or another workspace: it doesn't call them back.
  if (now?.workspaceId === workspaceId && now.place.chat === NEW_CHAT) putChat(now, chatId, true);
}

/**
 * A message of theirs goes out in this chat, or made it (`made`): it is their last one. The message may
 * have waited, for a file or the connection, and they have another chat on screen by now: then this
 * one only joins the recent ones. Nothing here opens a chat they closed.
 */
export function wroteIn(chatId: string, workspaceId: string, made?: boolean): void {
  const now = here();
  if (!now) return;
  const recent = recentChatsStore(now.userId, workspaceId);
  const { chat } = now.place;
  const own = made || undefined;
  if (now.workspaceId === workspaceId && chat !== null && chat !== NEW_CHAT && chat !== chatId) recent.add(chatId, own);
  else {
    recent.wrote(chatId, own);
    recent.showed(chatId);
  }
}

/** The chat on screen is gone, deleted or out of reach: a new one takes its place. */
export function chatGone(chatId: string): void {
  const now = here();
  if (!now) return;
  now.recent.forget([chatId]);
  if (now.place.chat === chatId) putChat(now, NEW_CHAT, true);
}

/**
 * A chat the person can't open, or that is gone, and that they haven't seen. One they asked for stays,
 * and one alone does: its place says why (../no-access.tsx). For the one they had last, a new one
 * will do. One that came with a page goes without a word, for they came for the page.
 */
export function outOfReach(chatId: string): void {
  const now = here();
  if (!now) return;
  const { place, recent, router } = now;
  recent.forget([chatId]);
  if (place.chat !== chatId) return;
  const { asked } = howItCame(chatId);
  if (asked === "last") showChat(NEW_CHAT, { replace: true, focus: keyboardIsFree() });
  else if (place.page) {
    if (!asked) letGo(now, chatId);
  }
  // Home showed it last: its own page is behind it.
  else if (place.section === "files" && cameByItself(router)) put(now, { ...at.home(), search: { chat: undefined } }, true);
}

/** The page has the chat it had before this one, else the one it opens with. */
function letGo(now: Here, chatId: string): void {
  const { place, recent } = now;
  const opens = opensWithChat(place.section) && !recent.getSnapshot().closed && roomBeside();
  const chat = howItCame(chatId).instead ?? (opens ? (recent.comesByItself() ?? NEW_CHAT) : null);
  putChat(now, chat, true, chat !== null);
}

/**
 * An address of this workspace named a chat of another one the person is in (`slug`). Beside a page it
 * goes like any other that isn't here; alone it opens where it is.
 */
export function chatElsewhere(chatId: string, slug: string | undefined): void {
  const now = here();
  if (!now || now.place.chat !== chatId) return;
  now.recent.forget([chatId]);
  if (now.place.page) letGo(now, chatId);
  else if (slug) void now.router.navigate({ href: pathIn(slug, at.chat({ id: chatId })), replace: true } as never);
  else chatGone(chatId);
}

/** Nobody types elsewhere by now: the keyboard is in the chat, or nowhere since what it was in went. */
function keyboardIsFree(): boolean {
  const on = globalThis.document?.activeElement;
  return !on || on === document.body || on.closest("[data-pane=chat]") !== null;
}

/** Puts the cursor in the chat's message box, once it is there: the column may only be on its way. */
export function focusMessageBox(tries = 30): void {
  globalThis.requestAnimationFrame?.(() =>
    requestAnimationFrame(() => {
      const box = document.querySelector<HTMLTextAreaElement>("[data-pane=chat] [data-message-box]");
      if (box && !box.closest("[inert]")) box.focus();
      else if (tries > 0) focusMessageBox(tries - 1);
    }),
  );
}

/** For tests. */
export function resetMoves(): void {
  leftPage = null;
  passing = null;
  passBy(false);
}

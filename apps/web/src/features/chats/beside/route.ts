import type { AnyRouter, RouterHistory, SearchMiddleware } from "@tanstack/react-router";
import { NEW_CHAT, addressOf, chatIn, placeOf, type Address, type Place } from "./place";

/*
 * The chat beside the page, in the router. A chat stays beside you from page to page until you close
 * it: a link that says nothing about `chat` keeps it, one that says `chat: undefined` drops it, and
 * Chats has its own in the path. `carryChat` is on the shell's route and does that for every link in
 * the app, so no page has to. `arrivalOf` is what changes about it on arriving in another section.
 */

export interface ChatSearch {
  chat?: string;
}

/** The shell's search: the chat, left out when the address names none. A key set to undefined would drop the chat from every link. */
export function validateChatSearch(search: Record<string, unknown>): ChatSearch {
  const chat = chatIn(search.chat);
  return chat ? { chat } : {};
}

/** Where a link leads: a section, or Home's own address (`home`) in it. */
type Destination = string | null;
export const HOME_ADDRESS = "home";

// The routes of an address run their search middleware from the shell's down and back up, in one
// go. A section says its name on the way down, for `carryChat` to read on the way up.
let destination: Destination = null;

/** On a section's route (shell/routes.ts), and on Home's own address: the link leads here. */
export const leadsTo =
  (section: string): SearchMiddleware<Record<string, unknown>> =>
  ({ search, next }) => {
    destination = section;
    return next(search);
  };

/** What a link needs to know of Home before it takes a chat there. */
export interface HomeFacts {
  /** A file, or anything else in a tab, is in view in Home. */
  file: boolean;
  /** The chat Home showed last over its whole width. */
  chat: string | null;
}

/** The chat that comes along from `from` to where a link leads; null when it stays behind. Nothing may be at that address (`to` is null): it is a page like any other. */
function comesAlong(from: Place, to: Destination, home: HomeFacts, untouched: boolean): string | null {
  if (!from.chat || to === "chats") return null;
  // Within Home: a chat that has the width to itself makes room for the file you open.
  if (from.section === "files" && (to === "files" || to === HOME_ADDRESS)) return from.chat;
  // It was the page itself, and you left it.
  if (!from.page) return null;
  // One that came by itself, with nothing in it, is the next section's to decide.
  if (from.chat === NEW_CHAT && untouched && from.section !== to) return null;
  // Home with no file open shows its own page, unless it showed a chat last.
  if (to === HOME_ADDRESS && !home.file && !home.chat) return null;
  return from.chat;
}

/** On the shell's route: every link in the app takes the chat beside you along, or says it doesn't. */
export const carryChat: SearchMiddleware<ChatSearch> = ({ search: leaving, next }) => {
  destination = null;
  // What the sections below keep in the address goes through here too.
  const search = leaving as ChatSearch & Record<string, unknown>;
  const result = next(search) as ChatSearch & Record<string, unknown>;
  const to = destination as Destination;
  if (to === "chats") {
    // The chat is in the path there. What is open beside it stays when you open another chat.
    const { chat: _chat, ...rest } = result;
    return search.file && !("file" in rest) && placeNow()?.section === "chats" ? { ...rest, file: search.file } : rest;
  }
  if ("chat" in result) return result;
  // Home's own page, asked for by its address (features/home/ask.ts).
  if (to === HOME_ADDRESS && result.ask) return result;
  const from = placeNow();
  // Before the app shows a page there is only the address to go by.
  const chat = from ? comesAlong(from, to, app.home(), app.untouched()) : chatIn(search.chat);
  return chat ? { ...result, chat } : result;
};

// Where the app is -----------------------------------------------------------------------------

/**
 * How the person came to a page: `load`, the first one; `go`, a link, a row, a button; `back`, Back or
 * Forward; `replace`, the address put right where they are. What is put right on the way is part of the way.
 */
export type Move = "load" | "go" | "back" | "replace";

/** What the app around the router knows (./arrive.ts). */
export interface RouteFacts {
  home: () => HomeFacts;
  /** The new chat beside the page came by itself, and nothing is in it. */
  untouched: () => boolean;
}

let router: AnyRouter | null = null;
let app: RouteFacts = { home: () => ({ file: false, chat: null }), untouched: () => true };
/** The move under way; null between moves. */
let move: Move | null = "load";
/** The page stays as it is and only the chat beside it changes. */
let samePage = false;

/** Which page an address shows, whatever chat is beside it. Chats has a page only with something beside the chat. */
function pageOf(location: { pathname: string; search: unknown }): string | null {
  const { chat: _chat, ...search } = location.search as ChatSearch & Record<string, unknown>;
  if (addressAt(location)?.section !== "chats") return `${location.pathname}?${JSON.stringify(search)}`;
  return search.file ? `file:${String(search.file)}` : null;
}

/** Follows the app's router (router.tsx), so links know which chat is beside the page. `resolved` hears of every move once its page is there. */
export function followRouter(next: AnyRouter, { resolved, ...facts }: RouteFacts & { resolved?: (move: Move) => void }): void {
  router = next;
  app = facts;
  move = "load";
  samePage = false;
  // Before the router hears of a move, so a route's `beforeLoad` can ask how it came about.
  (next.history as RouterHistory).subscribe(({ action }) => {
    if (action.type === "PUSH") move = "go";
    else if (action.type === "REPLACE") move ??= "replace";
    else move = "back";
  });
  next.subscribe("onBeforeLoad", ({ fromLocation, toLocation }) => {
    const page = fromLocation ? pageOf(fromLocation) : null;
    samePage = page !== null && page === pageOf(toLocation);
  });
  next.subscribe("onResolved", () => {
    const how = move ?? "replace";
    move = null;
    resolved?.(how);
  });
}

export const isGoingBack = (): boolean => move === "back";

const scrollsBack = new Set<() => void>();

/** Whether the router puts a page back where it was scrolled (router.tsx): not while only the chat beside it changes. */
export function restoresScroll(): boolean {
  if (samePage) return false;
  for (const listener of scrollsBack) listener();
  return true;
}

/** Just before the router does, for what has to stay where it is. */
export function beforeScrollsBack(listener: () => void): () => void {
  scrollsBack.add(listener);
  return () => scrollsBack.delete(listener);
}

/** The place on screen: the pages the router has put there, not one still loading. Null before the first. */
export function placeShown(): Place | null {
  const matches = router?.state.matches ?? [];
  return matches.length ? placeOf(addressOf(matches), app.home().file) : null;
}

/** What a location of the router says, without its page being loaded. */
export function addressAt({ pathname, search }: { pathname: string; search: unknown }): Address | null {
  if (!router) return null;
  const [routes, params] = router.getMatchedRoutes(pathname);
  return addressOf(routes.map((route) => ({ pathname, params, search, staticData: route.options.staticData as { activity?: string } | undefined })));
}

/** The newest place asked for, which links lead away from: the router builds their addresses from it. */
export function placeNow(): Place | null {
  const address = router?.state.matches.length ? addressAt(router.latestLocation) : null;
  return address && placeOf(address, app.home().file);
}

// Arriving ---------------------------------------------------------------------------------------

/** The sections with the chat beside them from the start. Not Home, Inbox, History, Apps and Settings. */
const WITH_A_CHAT: ReadonlySet<string> = new Set(["tasks", "design", "routines", "plugins", "code"]);

export const opensWithChat = (section: string | null): boolean => section !== null && WITH_A_CHAT.has(section);

export interface Arriving {
  /** What was on screen; null on the first page, or coming from outside the shell. */
  from: Place | null;
  to: Place;
  /** The address is a section's own, with nothing named in it: `/`, `/chats`. */
  bare: boolean;
  /** By Back or Forward: the address is right as it is. */
  back: boolean;
  /** Home's own page was asked for (`?ask=1`). */
  ask: boolean;
}

/** What the person's browser remembers, read only when a rule needs it. */
export interface ArrivalFacts {
  /** They closed the chat beside the page. */
  closed: () => boolean;
  /** Everything fits with a chat beside the page. */
  room: () => boolean;
  /** The chat that comes beside a page by itself; null: a new one. */
  last: () => string | null;
  home: () => HomeFacts;
  /** Words wait for a new chat (../new-chat-text.ts). */
  wordsWaiting: () => boolean;
}

/** What has to change about an address: the chat in it, or a chat's own page. Null: nothing. */
export type Arrival = { chat: string | null } | { open: string } | null;

export function arrivalOf({ from, to, bare, back, ask }: Arriving, facts: ArrivalFacts): Arrival {
  const moved = from !== null && from.workspace !== to.workspace;
  // A chat belongs to its workspace: it doesn't come along to another.
  const left = moved && to.chat !== null && to.chat !== NEW_CHAT && to.chat === from.chat;
  const chat = left ? null : to.chat;
  const keep: Arrival = left && to.section !== "chats" ? { chat: null } : null;
  // Back and Forward lead to where you were, with or without a chat.
  if (back) return keep;
  const entered = from === null || moved || from.section !== to.section;
  if (!entered) return keep;

  // "Chats", with a chat beside the page: that chat, over the whole width.
  if (to.section === "chats") {
    const beside = !moved && from?.page && from.chat && from.chat !== NEW_CHAT ? from.chat : null;
    return bare && beside && !facts.wordsWaiting() ? { open: beside } : null;
  }
  if (chat) return keep;
  // Home: what was last open there.
  if (to.section === "files") {
    if (!bare || ask) return keep;
    const home = facts.home();
    return !home.file && home.chat ? { chat: home.chat } : keep;
  }
  if (!opensWithChat(to.section) || facts.closed() || !facts.room()) return keep;
  return { chat: facts.last() ?? NEW_CHAT };
}

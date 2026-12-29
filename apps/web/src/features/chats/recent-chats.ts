import { useSyncExternalStore } from "react";
import type { Chat } from "@/lib/api/types";
import { readStored, writeStored } from "@/lib/local-storage";

/*
 * The chats a person had open in this browser, per workspace: what the title's menu lists under
 * Recent and ⌃Tab goes through, which one comes beside a page by itself, and which have something
 * new. This only remembers. Which chat is on screen is in the address (./beside/place.ts).
 *
 * Every change starts from what is stored now, so two tabs of the app don't undo each other's, and
 * a tab hears about the others' changes.
 */

export interface RecentChat {
  id: string;
  /** When they last opened it themselves or wrote in it. A chat that came by itself doesn't count. */
  usedAt: number;
  /** Theirs alone: they made it, nobody else is in it and it isn't archived. False until the list of chats says so. */
  own: boolean;
}

export interface RecentChats {
  /** The ones they used last first. */
  chats: readonly RecentChat[];
  /** They closed the chat beside the page: none comes by itself until they open one. */
  closed: boolean;
  /** The chat Home showed last over its whole width; null when that was its own page or a file. */
  home: string | null;
  /** Per chat: its `updatedAt` when it was last on screen here. */
  seen: Readonly<Record<string, string>>;
  /** Chats an agent finished in while they weren't on screen. */
  unread: readonly string[];
}

/** How many chats are remembered; the menu shows fewer. */
export const RECENT_LIMIT = 30;
/** For how many chats the last look is remembered. */
const SEEN_LIMIT = 200;
/** A chat used longer ago than this doesn't come beside a page by itself. */
export const STAYS_LAST_FOR = 12 * 60 * 60 * 1000;

export const NO_RECENT_CHATS: RecentChats = { chats: [], closed: false, home: null, seen: {}, unread: [] };

/** Whether a chat is the person's alone, so that words meant for the agent never land with other people. */
export function isYoursAlone(chat: Pick<Chat, "createdBy" | "access" | "memberCount" | "archived">, userId: string): boolean {
  return chat.createdBy === userId && (chat.access ?? "owner") === "owner" && !chat.memberCount && !chat.archived;
}

/** Whether a chat has something new since it was last on screen here. Never for one that never was: the app doesn't know. */
export function hasNews(state: RecentChats, chatId: string, updatedAt: string | null | undefined, onScreen: string | null): boolean {
  if (chatId === onScreen) return false;
  if (state.unread.includes(chatId)) return true;
  const seen = state.seen[chatId];
  return Boolean(updatedAt) && seen !== undefined && updatedAt! > seen;
}

/** Whether the chat the person had last may come beside a page by itself: theirs alone, and used in the last 12 hours. */
export function mayComeByItself(chat: RecentChat | undefined, now: number): boolean {
  return Boolean(chat?.own) && now - chat!.usedAt < STAYS_LAST_FOR;
}

/** The chat after (or before) `current` in a list that goes round; the first one when `current` isn't in it. */
export function chatAfter(ids: readonly string[], current: string | null, step: 1 | -1): string | null {
  if (ids.length === 0) return null;
  const index = current ? ids.indexOf(current) : -1;
  if (index === -1) return ids[0]!;
  return ids[(index + step + ids.length) % ids.length]!;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : []);
const dates = (value: unknown): Record<string, string> =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {};

/** Reads what was stored, leaving out anything malformed. */
export function parseRecentChats(value: unknown): RecentChats {
  if (!isRecord(value)) return NO_RECENT_CHATS;
  const chats = (Array.isArray(value.chats) ? value.chats : [])
    .filter(isRecord)
    .filter((chat) => typeof chat.id === "string" && typeof chat.usedAt === "number" && Number.isFinite(chat.usedAt))
    .map((chat) => ({ id: chat.id as string, usedAt: chat.usedAt as number, own: chat.own === true }));
  return {
    chats,
    closed: value.closed === true,
    home: typeof value.home === "string" ? value.home : null,
    seen: dates(value.seen),
    unread: strings(value.unread),
  };
}

/**
 * What the chat column's tabs left behind (version 0.33.0 and before): the open chats, the one in
 * view first, and what was seen of them. Read once, and left where it is.
 */
export function fromChatTabs(value: unknown, usedAt: Readonly<Record<string, number>>): RecentChats {
  if (!isRecord(value) || !isRecord(value.tabs)) return NO_RECENT_CHATS;
  const active = value.tabs.active;
  const ids = strings(value.tabs.tabs).filter((id) => id !== "new");
  const chats = ids
    .map((id) => ({ id, usedAt: usedAt[id] ?? 0, own: false }))
    .sort((a, b) => Number(b.id === active) - Number(a.id === active) || b.usedAt - a.usedAt);
  return { ...NO_RECENT_CHATS, chats, seen: dates(value.seen), unread: strings(value.unread) };
}

const usedChat = (state: RecentChats, id: string, own: boolean | undefined, now: number): RecentChat => ({
  id,
  usedAt: now,
  own: own ?? state.chats.find((chat) => chat.id === id)?.own ?? false,
});

const withLast = (state: RecentChats, id: string, own: boolean | undefined, now: number): RecentChats => ({
  ...state,
  chats: [usedChat(state, id, own, now), ...state.chats.filter((chat) => chat.id !== id)].slice(0, RECENT_LIMIT),
});

export class RecentChatsStore {
  readonly #key: string;
  readonly #tabKey: string;
  readonly #newKey: string;
  readonly #listeners = new Set<() => void>();
  #state: RecentChats;
  /** The chat this tab showed last, kept here too for a browser that stores nothing. */
  #here: string | null = null;
  #newWasLast = false;

  constructor(
    private readonly userId: string,
    workspaceId: string,
  ) {
    // The person's id last, as every key a sign-out forgets (lib/person-storage.ts).
    this.#key = `otterflo.recent-chats.${workspaceId}@${userId}`;
    this.#tabKey = `otterflo.chat-here.${workspaceId}@${userId}`;
    this.#newKey = `otterflo.new-chat-here.${workspaceId}@${userId}`;
    const stored = readStored<unknown>(this.#key, null, isRecord);
    this.#state = stored
      ? parseRecentChats(stored)
      : fromChatTabs(
          readStored<unknown>(`otterflo.chat-tabs.${userId}.${workspaceId}`, null, isRecord),
          readStored(`otterflo.tab-used.chats.${workspaceId}@${userId}`, {}, (value): value is Record<string, number> => isRecord(value)),
        );
    this.#here = readTab(this.#tabKey);
    this.#newWasLast = readTab(this.#newKey) !== null;
    // For as long as the page is there, also while nothing on it draws this: the next section asks whether the chat was closed.
    globalThis.addEventListener?.("storage", this.#onStorage);
  }

  getSnapshot = (): RecentChats => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Another tab changed it. */
  #onStorage = (event: StorageEvent): void => {
    if (event.key !== null && event.key !== this.#key) return;
    this.#state = this.#stored();
    this.#tell();
  };

  /** What is stored now; what this tab has where nothing is stored. */
  #stored(): RecentChats {
    const stored = readStored<unknown>(this.#key, null, isRecord);
    return stored ? parseRecentChats(stored) : this.#state;
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }

  #change(change: (state: RecentChats) => RecentChats): void {
    const stored = this.#stored();
    const next = change(stored);
    if (next !== stored) writeStored(this.#key, next);
    else if (JSON.stringify(next) === JSON.stringify(this.#state)) return;
    this.#state = next;
    this.#tell();
  }

  /** They opened this chat themselves: it is their last one, and the column isn't closed any more. */
  use(chatId: string, own?: boolean, now = Date.now()): void {
    this.#change((state) => ({ ...withLast(state, chatId, own, now), closed: false }));
  }

  /** They wrote in it, or their message made it: it is their last one. The column stays as they left it, for a message can go out after that. */
  wrote(chatId: string, own?: boolean, now = Date.now()): void {
    this.#change((state) => withLast(state, chatId, own, now));
  }

  /** Behind the one on screen (⌘-click in the Otterflo app): among the recent ones, right after it. */
  add(chatId: string, own?: boolean, now = Date.now()): void {
    this.#change((state) => {
      const [first, ...rest] = state.chats;
      if (first?.id === chatId) return state;
      return { ...state, chats: [...(first ? [first] : []), usedChat(state, chatId, own, now), ...rest.filter((chat) => chat.id !== chatId)].slice(0, RECENT_LIMIT) };
    });
  }

  /** The chat beside the page closed, or came back. */
  setClosed(closed: boolean): void {
    this.#change((state) => (state.closed === closed ? state : { ...state, closed }));
  }

  /** Home showed this chat over its whole width; null: its own page, or a file. */
  setHome(home: string | null): void {
    this.#change((state) => (state.home === home ? state : { ...state, home }));
  }

  /** These are gone: deleted, or out of the person's reach. */
  forget(ids: readonly string[]): void {
    if (this.#here && ids.includes(this.#here)) this.#setHere(null);
    this.#change((state) => {
      if (!ids.some((id) => id in state.seen || id === state.home || state.unread.includes(id) || state.chats.some((chat) => chat.id === id))) return state;
      const kept = (id: string) => !ids.includes(id);
      return {
        ...state,
        chats: state.chats.filter((chat) => kept(chat.id)),
        home: state.home && kept(state.home) ? state.home : null,
        seen: Object.fromEntries(Object.entries(state.seen).filter(([id]) => kept(id))),
        unread: state.unread.filter(kept),
      };
    });
  }

  /** Clear recent: the list starts over, with the chat on screen in it. What is new in the others still shows in the list of chats. */
  clear(onScreen: string | null): void {
    this.#change((state) => ({ ...state, chats: state.chats.filter((chat) => chat.id === onScreen) }));
  }

  /** The chat on screen is seen as of `updatedAt`. */
  see(chatId: string, updatedAt: string): void {
    this.#change((state) => {
      if (state.seen[chatId] === updatedAt && !state.unread.includes(chatId)) return state;
      // The newest looks stay when there are too many: the order they were written in.
      const rest = Object.entries(state.seen).filter(([id]) => id !== chatId);
      return { ...state, seen: Object.fromEntries([...rest, [chatId, updatedAt]].slice(-SEEN_LIMIT)), unread: state.unread.filter((id) => id !== chatId) };
    });
  }

  /** An agent finished in a chat that isn't on screen. Only one that was open here has a mark. */
  news(chatId: string): void {
    this.#change((state) => (state.seen[chatId] === undefined || state.unread.includes(chatId) ? state : { ...state, unread: [...state.unread, chatId] }));
  }

  /**
   * The list of chats loaded: which of the remembered ones are still theirs alone. One that isn't
   * in the list (archived, or gone) isn't.
   */
  sync(list: readonly Chat[]): void {
    const byId = new Map(list.map((chat) => [chat.id, chat]));
    this.#change((state) => {
      const chats = state.chats.map((chat) => {
        const listed = byId.get(chat.id);
        const own = Boolean(listed) && isYoursAlone(listed!, this.userId);
        return own === chat.own ? chat : { ...chat, own };
      });
      return chats.every((chat, index) => chat === state.chats[index]) ? state : { ...state, chats };
    });
  }

  /** The chat this tab showed last: the one ⌘J brings back. */
  get here(): string | null {
    return this.#here;
  }

  /** A new chat was on screen since: what was written in it and not sent is what the person had last. */
  get newWasLast(): boolean {
    return this.#newWasLast;
  }

  /** A chat is on screen; null: a new one, which has no id yet. */
  showed(chatId: string | null): void {
    if (chatId !== null && chatId !== this.#here) this.#setHere(chatId);
    if (this.#newWasLast === (chatId === null)) return;
    this.#newWasLast = chatId === null;
    writeTab(this.#newKey, this.#newWasLast ? "true" : null);
  }

  #setHere(chatId: string | null): void {
    this.#here = chatId;
    writeTab(this.#tabKey, chatId);
  }

  /**
   * The chat to put beside a page by itself: the one this tab showed last, else the last one of the
   * browser, when it is theirs alone and they used it today. Null: a new one.
   */
  comesByItself(now = Date.now()): string | null {
    const { chats } = this.#state;
    const last = chats.find((chat) => chat.id === this.#here) ?? chats[0];
    return mayComeByItself(last, now) ? last!.id : null;
  }
}

/** Per tab: `sessionStorage`, which a reload keeps. */
function readTab(key: string): string | null {
  try {
    return globalThis.sessionStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeTab(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.sessionStorage?.removeItem(key);
    else globalThis.sessionStorage?.setItem(key, value);
  } catch {
    // Storage off: the tab remembers it until it is reloaded.
  }
}

const stores = new Map<string, RecentChatsStore>();

/** The chats of one person in one workspace, one store for the page. */
export function recentChatsStore(userId: string, workspaceId: string): RecentChatsStore {
  const key = `${workspaceId}@${userId}`;
  let store = stores.get(key);
  if (!store) {
    store = new RecentChatsStore(userId, workspaceId);
    stores.set(key, store);
  }
  return store;
}

/** For tests. */
export function resetRecentChats(): void {
  stores.clear();
}

export function useRecentChats(userId: string, workspaceId: string): RecentChats {
  const store = recentChatsStore(userId, workspaceId);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

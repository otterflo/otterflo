import { useSyncExternalStore } from "react";
import { readStored, writeStored } from "@/lib/local-storage";
import { activateTab, closeOtherTabs, closeTab, cycleTab, keepTab, moveTab, openTab, parseTabs, type TabsState } from "@/features/files/tabs";
import { recordTabUse } from "@/lib/tab-usage";

/*
 * Chat tabs in the chat column beside the files (2026-12-08): one tab per open chat, like the file
 * tabs. A tab is a chat's id, or `NEW_CHAT` for a chat not started yet (at most one). Opening a
 * chat focuses its tab, or opens one after the active tab; it takes the place of the active tab
 * only when that is an untouched New chat. Every tab can close: with none left the chat column
 * closes, and with no file open either Home shows its New screen (features/files/workbench.tsx).
 *
 * Remembered on this device per person and workspace, with when each chat was last seen in its
 * tab and which have news since (an agent's run ended there while another tab was in view), so a
 * tab shows a dot until it's opened.
 */

/** The tab of a chat not started yet. */
export const NEW_CHAT = "new";

export interface ChatTabsState {
  tabs: TabsState;
  /** Per chat: its `updatedAt` when it was last on screen in its tab. */
  seen: Readonly<Record<string, string>>;
  /** Chats with news not seen yet: an agent's run ended there while its tab was in the background. */
  unread: readonly string[];
}

/**
 * Opens a chat: focuses its tab when it's open; else replaces the active tab when that's an
 * untouched New chat, or opens a tab after the active one. `background` keeps the active tab.
 * `preview` (a single click in the side panel's Chats) opens it in the one preview tab, its title
 * in italic, replacing the preview tab there is, as file tabs do (features/files/tabs.ts); any
 * other open makes the chat's tab stick. A New chat is never a preview.
 */
export function openChatTab(state: TabsState, chatId: string, options: { background?: boolean; preview?: boolean } = {}): TabsState {
  // Open already: it comes forward, and opened any way but a single click it sticks.
  if (state.tabs.includes(chatId)) return openTab(state, chatId, options);
  // A single click in the side panel's Chats replaces the preview tab in place, if there's one.
  if (options.preview && state.preview && state.tabs.includes(state.preview)) return openTab(state, chatId, options);
  if (!options.background && state.active === NEW_CHAT) {
    const tabs = state.tabs.map((tab) => (tab === NEW_CHAT ? chatId : tab));
    const preview = options.preview ? chatId : state.preview;
    return { tabs, active: chatId, ...(preview ? { preview } : {}) };
  }
  return openTab(state, chatId, options);
}

/** Opens the New chat tab: focuses it when there is one, else adds it after the active tab. */
export function openNewChatTab(state: TabsState): TabsState {
  return state.tabs.includes(NEW_CHAT) ? activateTab(state, NEW_CHAT) : openTab(state, NEW_CHAT);
}

/** Closes tabs; the neighbor takes over. The last one can close too: no tab, no chat column. */
export function closeChatTabs(state: TabsState, ids: readonly string[]): TabsState {
  let next = state;
  for (const id of ids) next = closeTab(next, id);
  return next;
}

/** Whether a chat changed since it was last on screen in its tab. Never for the tab in view. */
export function isUnread(state: ChatTabsState, chatId: string, updatedAt: string | null | undefined): boolean {
  if (chatId === NEW_CHAT || state.tabs.active === chatId) return false;
  if (state.unread.includes(chatId)) return true;
  const seen = state.seen[chatId];
  return Boolean(updatedAt) && seen !== undefined && updatedAt! > seen;
}

/** The storage key: per person and workspace, so two people on one device keep their own tabs. */
export function chatTabsKey(userId: string, workspaceId: string): string {
  return `otterflo.chat-tabs.${userId}.${workspaceId}`;
}

const isRecord = (value: unknown): value is Record<string, string> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every((each) => typeof each === "string");

/** Reads stored chat tabs back, dropping anything malformed. */
export function parseChatTabs(value: unknown): ChatTabsState {
  const raw = (value && typeof value === "object" ? value : {}) as { tabs?: unknown; seen?: unknown; unread?: unknown };
  const tabs = parseTabs(raw.tabs);
  const unread = Array.isArray(raw.unread) ? raw.unread.filter((id): id is string => typeof id === "string" && tabs.tabs.includes(id)) : [];
  return { tabs, seen: isRecord(raw.seen) ? raw.seen : {}, unread };
}

export class ChatTabsStore {
  readonly #key: string;
  readonly #listeners = new Set<() => void>();
  #state: ChatTabsState;

  readonly #workspaceId: string;

  constructor(userId: string, workspaceId: string) {
    this.#workspaceId = workspaceId;
    this.#key = chatTabsKey(userId, workspaceId);
    this.#state = parseChatTabs(readStored<unknown>(this.#key, null, (value): value is unknown => true));
  }

  getSnapshot = (): ChatTabsState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(patch: Partial<ChatTabsState>): void {
    const next = { ...this.#state, ...patch };
    if (next.tabs === this.#state.tabs && next.seen === this.#state.seen && next.unread === this.#state.unread) return;
    // What's in view has no news; closed chats take their marks with them.
    const unread = next.unread.filter((id) => id !== next.tabs.active && next.tabs.tabs.includes(id));
    this.#state = { ...next, unread: unread.length === next.unread.length ? next.unread : unread };
    const seen = Object.fromEntries(Object.entries(next.seen).filter(([id]) => next.tabs.tabs.includes(id)));
    writeStored(this.#key, { tabs: next.tabs, seen, unread });
    for (const listener of this.#listeners) listener();
  }

  open(chatId: string, options: { background?: boolean; preview?: boolean } = {}): void {
    if (!options.background) recordTabUse("chats", this.#workspaceId, chatId);
    this.#set({ tabs: openChatTab(this.#state.tabs, chatId, options) });
  }

  openNew(): void {
    this.#set({ tabs: openNewChatTab(this.#state.tabs) });
  }

  activate(id: string): void {
    recordTabUse("chats", this.#workspaceId, id);
    this.#set({ tabs: activateTab(this.#state.tabs, id) });
  }

  close(ids: readonly string[]): void {
    this.#set({ tabs: closeChatTabs(this.#state.tabs, ids) });
  }

  closeOthers(id: string): void {
    this.#set({ tabs: closeOtherTabs(this.#state.tabs, id) });
  }

  /** The preview tab sticks: double-clicked, kept from its menu, or a message sent in it. */
  keep(id: string): void {
    this.#set({ tabs: keepTab(this.#state.tabs, id) });
  }

  move(id: string, toIndex: number): void {
    this.#set({ tabs: moveTab(this.#state.tabs, id, toIndex) });
  }

  cycle(step: 1 | -1): void {
    this.#set({ tabs: cycleTab(this.#state.tabs, step) });
  }

  /** News in a chat whose tab isn't in view (an agent's run there ended). */
  markUnread(chatId: string): void {
    if (chatId === this.#state.tabs.active || this.#state.unread.includes(chatId) || !this.#state.tabs.tabs.includes(chatId)) return;
    this.#set({ unread: [...this.#state.unread, chatId] });
  }

  /** The chat in view was seen as of `updatedAt`. */
  markSeen(chatId: string, updatedAt: string): void {
    if (this.#state.seen[chatId] === updatedAt) return;
    this.#set({ seen: { ...this.#state.seen, [chatId]: updatedAt } });
  }
}

const stores = new Map<string, ChatTabsStore>();

/** The chat tabs of one person in one workspace (one store per key, shared by the page). */
export function chatTabsStore(userId: string, workspaceId: string): ChatTabsStore {
  const key = chatTabsKey(userId, workspaceId);
  let store = stores.get(key);
  if (!store) {
    store = new ChatTabsStore(userId, workspaceId);
    stores.set(key, store);
  }
  return store;
}

export function useChatTabs(userId: string, workspaceId: string): ChatTabsState {
  const store = chatTabsStore(userId, workspaceId);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

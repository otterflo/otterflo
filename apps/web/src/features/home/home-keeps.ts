import type { TabsState } from "@/features/files/tabs";
import { filesStore } from "@/features/files/files-store";
import { chatTabsStore } from "@/features/chats/chat-tabs";
import { pruneTabUse, tabUsage } from "@/lib/tab-usage";

/*
 * Home keeps what you open (2026-12-08): a chat opened on the Chats page, a task's page in Tasks,
 * a design in Design (and a file from Search or the Inbox, which already open in Files) also opens
 * as a tab in Home, in the background: you stay where you are, and coming back to Home finds them
 * open, the latest one in each pane in view. Only opening an item does this, never browsing a list.
 * Home keeps at most 20 file tabs and 10 chat tabs; past that the least recently used tab closes,
 * never the one in view, a file with unsaved changes or a chat an agent is working in.
 */

export const HOME_TAB_LIMITS = { files: 20, chats: 10 } as const;

/**
 * The tabs to close to get down to `max`: the least recently used first (never used: oldest),
 * never the tab in view or one `keep` holds on to.
 */
export function tabsToClose(state: TabsState, max: number, lastUsed: (id: string) => number, keep: (id: string) => boolean): string[] {
  const over = state.tabs.length - max;
  if (over <= 0) return [];
  const candidates = state.tabs.filter((id) => id !== state.active && !keep(id)).sort((a, b) => lastUsed(a) - lastUsed(b));
  return candidates.slice(0, over);
}

/** Opens a file (a task's file, a design) as a sticky tab in Home's file panel, and keeps Home within its cap. */
export function keepFileInHome(workspaceId: string, nodeId: string): void {
  const store = filesStore(workspaceId);
  store.openFile(nodeId);
  trimFileTabs(workspaceId);
}

/** Opens a chat as a sticky tab in Home's chat column, and keeps Home within its cap. */
export function keepChatInHome(userId: string, workspaceId: string, chatId: string, running: ReadonlySet<string>): void {
  chatTabsStore(userId, workspaceId).open(chatId);
  trimChatTabs(userId, workspaceId, running);
}

export function trimFileTabs(workspaceId: string): void {
  const store = filesStore(workspaceId);
  const state = store.getSnapshot();
  const usage = tabUsage("files", workspaceId);
  for (const id of tabsToClose(state.tabs, HOME_TAB_LIMITS.files, (id) => usage[id] ?? 0, (id) => Boolean(state.drafts[id]))) store.closeFile(id);
  pruneTabUse("files", workspaceId, store.getSnapshot().tabs.tabs);
}

export function trimChatTabs(userId: string, workspaceId: string, running: ReadonlySet<string>): void {
  const store = chatTabsStore(userId, workspaceId);
  const usage = tabUsage("chats", workspaceId);
  const close = tabsToClose(store.getSnapshot().tabs, HOME_TAB_LIMITS.chats, (id) => usage[id] ?? 0, (id) => running.has(id));
  if (close.length) store.close(close);
  pruneTabUse("chats", workspaceId, store.getSnapshot().tabs.tabs);
}
